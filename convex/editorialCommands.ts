import type { GenericDataModel, GenericMutationCtx } from "convex/server";
import { type GenericId, type Value } from "convex/values";

type MutationCtx = GenericMutationCtx<GenericDataModel>;
type Doc = Record<string, unknown> & {
  _id: GenericId<string>;
  _creationTime: number;
};

export type EditorialActor = {
  /** Resolved by a trusted server adapter; never supplied by a command payload. */
  authorId: GenericId<"users">;
};

export type ChapterBlockInput =
  | { type: "paragraph"; text: string; spans?: RichTextSpanInput[] }
  | { type: "blockquote"; text: string; spans?: RichTextSpanInput[] }
  | { type: "sceneBreak" };
export type RichTextSpanInput = { text: string; marks?: ("bold" | "italic")[] };

export type TaxonomySlugConflict = "same-kind" | "cross-kind" | null;

/**
 * Keeps the globally unique taxonomy namespace explicit while allowing callers
 * to choose ensure-versus-create behavior later without reimplementing lookup.
 */
export function taxonomySlugConflict(
  existingKind: string | undefined,
  requestedKind: string,
): TaxonomySlugConflict {
  if (!existingKind) return null;
  return existingKind === requestedKind ? "same-kind" : "cross-kind";
}

export async function upsertSeriesCommand(
  ctx: MutationCtx,
  actor: EditorialActor,
  args: {
    id?: GenericId<"series">;
    title: string;
    slug: string;
    summary?: string;
    status: "draft" | "published" | "hidden" | "archived";
  },
) {
  const now = Date.now();
  const slug = normalizeSlug(args.slug);
  if (!slug) throw new Error("SLUG_REQUIRED: series slug is required.");
  const title = requiredText(
    args.title,
    "TITLE_REQUIRED: series title is required.",
  );
  await assertSlugAvailable(ctx, "series", slug, args.id);
  const patch = {
    authorId: actor.authorId,
    title,
    slug,
    description: cleanOptional(args.summary),
    status: args.status,
    updatedAt: now,
  };
  if (args.id) {
    const existing = await getDoc(ctx, args.id);
    await ctx.db.patch(args.id, {
      ...patch,
      revision: revisionOf(existing) + 1,
    });
    return { id: args.id, slug };
  }
  const id = await ctx.db.insert(
    "series",
    stripUndefined({
      ...patch,
      sortOrder: now,
      createdAt: now,
      revision: 1,
    }),
  );
  return { id, slug };
}

export async function upsertTaxonomyCommand(
  ctx: MutationCtx,
  actor: EditorialActor,
  args: {
    id?: GenericId<"tags">;
    kind: "genre" | "trope" | "warning";
    name: string;
    slug: string;
    description?: string;
    authorNote?: string;
  },
) {
  const now = Date.now();
  const slug = normalizeSlug(args.slug);
  if (!slug) throw new Error("SLUG_REQUIRED: tag slug is required.");
  const name = requiredText(args.name, "NAME_REQUIRED: tag name is required.");
  await assertTaxonomySlugAvailable(ctx, slug, args.kind, args.id);
  const patch = {
    authorId: actor.authorId,
    kind: args.kind,
    name,
    slug,
    description: cleanOptional(args.description),
    authorNote: cleanOptional(args.authorNote),
    updatedAt: now,
  };
  if (args.id) {
    const existing = await getDoc(ctx, args.id);
    await ctx.db.patch(args.id, {
      ...patch,
      revision: revisionOf(existing) + 1,
    });
    return { id: args.id, slug };
  }
  const id = await ctx.db.insert(
    "tags",
    stripUndefined({ ...patch, createdAt: now, revision: 1 }),
  );
  return { id, slug };
}

export async function upsertStoryCommand(
  ctx: MutationCtx,
  actor: EditorialActor,
  args: {
    id?: GenericId<"stories">;
    title: string;
    slug: string;
    subtitle?: string;
    synopsis: string;
    status: "draft" | "ongoing" | "completed" | "hidden" | "archived";
    seriesSlug?: string;
    featured: boolean;
    tagSlugs: string[];
    warningSlugs: string[];
    coverAssetId?: GenericId<"coverAssets">;
    removeCover?: boolean;
  },
) {
  const now = Date.now();
  const slug = normalizeSlug(args.slug);
  if (!slug) throw new Error("SLUG_REQUIRED: story slug is required.");
  const title = requiredText(
    args.title,
    "TITLE_REQUIRED: story title is required.",
  );
  const synopsis = requiredText(
    args.synopsis,
    "SYNOPSIS_REQUIRED: story synopsis is required.",
  );
  await assertSlugAvailable(ctx, "stories", slug, args.id);
  const seriesId = args.seriesSlug
    ? await findIdBySlug(ctx, "series", normalizeSlug(args.seriesSlug))
    : undefined;
  if (args.seriesSlug && !seriesId)
    throw new Error("SERIES_NOT_FOUND: selected series was not found.");
  const tagIds = await tagIdsForSlugs(ctx, args.tagSlugs);
  const warningTagIds = await tagIdsForSlugs(ctx, args.warningSlugs, "warning");
  const existing = args.id ? await getDoc(ctx, args.id) : null;
  const coverAssetId = args.removeCover
    ? undefined
    : (args.coverAssetId ?? optionalId(existing, "coverAssetId"));
  const patch = {
    authorId: actor.authorId,
    seriesId,
    coverAssetId,
    title,
    slug,
    subtitle: cleanOptional(args.subtitle),
    synopsis,
    status: args.status,
    featured: args.featured,
    tagIds,
    warningTagIds,
    updatedAt: now,
  };
  let storyId = args.id;
  if (storyId) {
    await ctx.db.patch(storyId, {
      ...patch,
      revision: revisionOf(existing) + 1,
    });
    if (args.removeCover && existing)
      await deleteCoverAsset(
        ctx,
        optionalId(existing, "coverAssetId") as
          | GenericId<"coverAssets">
          | undefined,
      );
  } else {
    storyId = await ctx.db.insert(
      "stories",
      stripUndefined({
        ...patch,
        revision: 1,
        sortOrder: now,
        publishedAt: isPublicStoryStatus(args.status) ? now : undefined,
        latestPublishedAt: undefined,
        createdAt: now,
      }),
    );
  }
  await rewriteStoryTags(ctx, storyId, tagIds, warningTagIds, now);
  return { id: storyId, slug };
}

export async function upsertChapterContentCommand(
  ctx: MutationCtx,
  actor: EditorialActor,
  args: {
    id?: GenericId<"chapters">;
    storySlug: string;
    title: string;
    slug: string;
    summary?: string;
    blocks: ChapterBlockInput[];
    wordCount: number;
  },
) {
  const now = Date.now();
  const story = await findBySlug(ctx, "stories", normalizeSlug(args.storySlug));
  if (!story) throw new Error("STORY_NOT_FOUND: story was not found.");
  const slug = normalizeSlug(args.slug);
  if (!slug) throw new Error("SLUG_REQUIRED: chapter slug is required.");
  const title = requiredText(
    args.title,
    "TITLE_REQUIRED: chapter title is required.",
  );
  await assertChapterSlugAvailable(ctx, String(story._id), slug, args.id);
  const existing = args.id ? await getDoc(ctx, args.id) : null;
  if (existing && idString(existing, "storyId") !== String(story._id))
    throw new Error(
      "CHAPTER_STORY_MISMATCH: chapter does not belong to this story.",
    );
  const sortOrder =
    optionalNumberField(existing, "sortOrder") ??
    nextChapterSortOrder(await chaptersForStory(ctx, String(story._id)));
  const patch = {
    storyId: story._id as GenericId<"stories">,
    authorId: actor.authorId,
    title,
    slug,
    summary: cleanOptional(args.summary),
    status: enumString(existing, "status", "draft"),
    sortOrder,
    wordCount: args.wordCount,
    updatedAt: now,
  };
  let chapterId = args.id;
  if (chapterId)
    await ctx.db.patch(chapterId, {
      ...patch,
      revision: revisionOf(existing) + 1,
    });
  else
    chapterId = await ctx.db.insert(
      "chapters",
      stripUndefined({ ...patch, revision: 1, createdAt: now }),
    );
  await rewriteChapterBlocks(
    ctx,
    chapterId,
    String(story._id),
    args.blocks,
    now,
  );
  return { id: chapterId, slug };
}

export async function reorderChaptersCommand(
  ctx: MutationCtx,
  _actor: EditorialActor,
  args: { storySlug: string; chapterIds: GenericId<"chapters">[] },
) {
  const story = await findBySlug(ctx, "stories", normalizeSlug(args.storySlug));
  if (!story) throw new Error("STORY_NOT_FOUND: story was not found.");
  const chapters = await chaptersForStory(ctx, String(story._id));
  if (
    chapters.length !== args.chapterIds.length ||
    new Set(args.chapterIds.map(String)).size !== args.chapterIds.length
  ) {
    throw new Error(
      args.chapterIds.length === chapters.length
        ? "ORDER_MISMATCH: chapter order cannot contain duplicates."
        : "ORDER_MISMATCH: every chapter must be included.",
    );
  }
  const chapterById = new Map(
    chapters.map((chapter) => [String(chapter._id), chapter]),
  );
  const now = Date.now();
  for (let index = 0; index < args.chapterIds.length; index += 1) {
    const chapterId = args.chapterIds[index];
    const chapter = chapterById.get(String(chapterId));
    if (!chapter) throw new Error("ORDER_MISMATCH: ordered chapter not found.");
    await ctx.db.patch(chapterId, {
      sortOrder: index + 1,
      updatedAt: now,
      revision: revisionOf(chapter) + 1,
    });
  }
  return { ok: true };
}

async function rewriteChapterBlocks(
  ctx: MutationCtx,
  chapterId: GenericId<"chapters">,
  storyId: string,
  blocks: ChapterBlockInput[],
  now: number,
) {
  const current = (await collect(ctx, "chapterBlocks")).filter(
    (block) => idString(block, "chapterId") === String(chapterId),
  );
  for (const block of current) await ctx.db.delete(block._id);
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    await ctx.db.insert(
      "chapterBlocks",
      stripUndefined({
        chapterId,
        storyId: storyId as GenericId<"stories">,
        sortOrder: index + 1,
        kind: block.type === "sceneBreak" ? "sceneBreak" : block.type,
        spans: block.type === "sceneBreak" ? undefined : block.spans,
        text: block.type === "sceneBreak" ? undefined : block.text,
        createdAt: now,
        updatedAt: now,
      }),
    );
  }
}
async function rewriteStoryTags(
  ctx: MutationCtx,
  storyId: GenericId<"stories">,
  tagIds: GenericId<"tags">[],
  warningTagIds: GenericId<"tags">[],
  now: number,
) {
  const current = (await collect(ctx, "storyTags")).filter(
    (row) => idString(row, "storyId") === String(storyId),
  );
  for (const row of current) await ctx.db.delete(row._id);
  for (const tagId of tagIds) {
    const tag = await getDoc(ctx, tagId);
    await ctx.db.insert("storyTags", {
      storyId,
      tagId,
      tagKind: enumString(tag, "kind", "genre"),
      createdAt: now,
    });
  }
  for (const tagId of warningTagIds)
    await ctx.db.insert("storyTags", {
      storyId,
      tagId,
      tagKind: "warning",
      createdAt: now,
    });
}
async function deleteCoverAsset(
  ctx: MutationCtx,
  coverAssetId: GenericId<"coverAssets"> | undefined,
) {
  if (!coverAssetId) return;
  const cover = await getDoc(ctx, coverAssetId);
  const storageId = cover
    ? (optionalId(cover, "storageId") as GenericId<"_storage"> | undefined)
    : undefined;
  if (storageId) await ctx.storage.delete(storageId);
  if (cover) await ctx.db.delete(cover._id);
}
async function tagIdsForSlugs(
  ctx: MutationCtx,
  slugs: string[],
  requiredKind?: string,
) {
  const tags = await collect(ctx, "tags");
  return slugs.map((rawSlug) => {
    const slug = normalizeSlug(rawSlug);
    const tag = tags.find(
      (item) =>
        stringField(item, "slug") === slug &&
        (!requiredKind || stringField(item, "kind") === requiredKind),
    );
    if (!tag) throw new Error(`TAG_NOT_FOUND: ${slug} was not found.`);
    return tag._id as GenericId<"tags">;
  });
}
async function assertTaxonomySlugAvailable(
  ctx: MutationCtx,
  slug: string,
  kind: string,
  ownId?: GenericId<string>,
) {
  const conflict = (await collect(ctx, "tags")).find(
    (doc) =>
      stringField(doc, "slug") === slug &&
      String(doc._id) !== String(ownId ?? ""),
  );
  const type = taxonomySlugConflict(
    conflict ? stringField(conflict, "kind") : undefined,
    kind,
  );
  // The CMS has one human-facing taxonomy slug contract. Keep the more
  // specific classification above for the future agent boundary.
  if (type) throw new Error("SLUG_CONFLICT: tags slug already exists.");
}
async function assertSlugAvailable(
  ctx: MutationCtx,
  table: string,
  slug: string,
  ownId?: GenericId<string>,
) {
  const conflict = (await collect(ctx, table)).find(
    (doc) =>
      stringField(doc, "slug") === slug &&
      String(doc._id) !== String(ownId ?? ""),
  );
  if (conflict) throw new Error(`SLUG_CONFLICT: ${table} slug already exists.`);
}
async function assertChapterSlugAvailable(
  ctx: MutationCtx,
  storyId: string,
  slug: string,
  ownId?: GenericId<string>,
) {
  const conflict = (await collect(ctx, "chapters")).find(
    (chapter) =>
      idString(chapter, "storyId") === storyId &&
      stringField(chapter, "slug") === slug &&
      String(chapter._id) !== String(ownId ?? ""),
  );
  if (conflict)
    throw new Error(
      "SLUG_CONFLICT: chapter slug already exists in this story.",
    );
}
async function findBySlug(ctx: MutationCtx, table: string, slug: string) {
  return (await collect(ctx, table)).find(
    (doc) => stringField(doc, "slug") === slug,
  );
}
async function findIdBySlug(ctx: MutationCtx, table: string, slug: string) {
  return (
    ((await findBySlug(ctx, table, slug))?._id as GenericId<string>) ??
    undefined
  );
}
async function getDoc(ctx: MutationCtx, id: GenericId<string>) {
  return (await ctx.db.get(id)) as Doc | null;
}
async function collect(ctx: MutationCtx, table: string) {
  return (await ctx.db.query(table).collect()) as Doc[];
}
async function chaptersForStory(ctx: MutationCtx, storyId: string) {
  return (await collect(ctx, "chapters"))
    .filter((chapter) => idString(chapter, "storyId") === storyId)
    .sort(bySortOrder);
}
function nextChapterSortOrder(chapters: Doc[]) {
  return (
    Math.max(
      0,
      ...chapters.map(
        (chapter) => optionalNumberField(chapter, "sortOrder") ?? 0,
      ),
    ) + 1
  );
}
function normalizeSlug(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
function cleanOptional(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
function requiredText(value: string, message: string) {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(message);
  return trimmed;
}
function isPublicStoryStatus(status: string) {
  return status === "ongoing" || status === "completed";
}
function stringField(doc: Doc | null | undefined, key: string) {
  const value = doc?.[key];
  return typeof value === "string" ? value : "";
}
function enumString<T extends string>(
  doc: Doc | null | undefined,
  key: string,
  fallback: T,
) {
  const value = doc?.[key];
  return typeof value === "string" ? value : fallback;
}
function optionalNumberField(doc: Doc | null | undefined, key: string) {
  const value = doc?.[key];
  return typeof value === "number" ? value : undefined;
}
function optionalId(doc: Doc | null | undefined, key: string) {
  const value = doc?.[key];
  return typeof value === "string" && value.length > 0
    ? (value as GenericId<string>)
    : undefined;
}
export function revisionOf(doc: Doc | null | undefined) {
  return optionalNumberField(doc, "revision") ?? 0;
}
function idString(doc: Doc, key: string) {
  const value = doc[key];
  return typeof value === "string" ? value : "";
}
function bySortOrder(first: Doc, second: Doc) {
  return (
    (optionalNumberField(first, "sortOrder") ?? first._creationTime) -
    (optionalNumberField(second, "sortOrder") ?? second._creationTime)
  );
}
function stripUndefined(object: Record<string, unknown>) {
  const output: Record<string, Value> = {};
  for (const [key, value] of Object.entries(object))
    if (value !== undefined) output[key] = value as Value;
  return output;
}
