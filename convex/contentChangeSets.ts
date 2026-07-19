import { mutationGeneric, queryGeneric } from "convex/server";
import type {
  GenericDataModel,
  GenericMutationCtx,
  GenericQueryCtx,
  UserIdentity,
} from "convex/server";
import { type GenericId, v } from "convex/values";
import {
  blocksToMarkdown,
  changeSetRequestChecksum,
  markdownToBlocks,
  parseChangeSetRequest,
} from "../src/lib/content-change-set";
import {
  countSerializedWords,
  type RichTextSpan,
  type SerializedChapterBlock,
} from "../src/lib/chapter-serialization";
import { parseAgentContentPackage } from "../src/lib/agent-write";
import { requireAuthorUser } from "./authorAuth";
import {
  executeStoredAgentPackage,
  validateParsedAgentPackage,
} from "./agentWrites";
import { agentTaskLookupKey } from "./agentTasks";

type QueryCtx = GenericQueryCtx<GenericDataModel>;
type MutationCtx = GenericMutationCtx<GenericDataModel>;
type Doc = Record<string, unknown> & {
  _id: GenericId<string>;
  _creationTime: number;
};
type StoredPatch = Record<string, string>;
type OperationDoc = Doc & {
  operationId: string;
  targetType: "story" | "chapter";
  targetId: string;
  expectedRevision: number;
  patch: StoredPatch;
};

const EXPORT_SELECTION_LIMIT = 100;
const EXPORT_CHAPTER_LIMIT = 100;
const EXPORT_BLOCK_LIMIT = 1_000;
const EXPORT_RESPONSE_BYTES = 250_000;

/** Authenticated export for authoring tools; it deliberately includes non-public content. */
export const exportContent = queryGeneric({
  args: {
    storyIds: v.optional(v.array(v.string())),
    storySlugs: v.optional(v.array(v.string())),
    chapterIds: v.optional(v.array(v.string())),
    chapterPaths: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    await requireAuthor(ctx);
    assertSelectionLimit(args);

    const selectedStories = deduplicateDocs([
      ...await selectedDocs(ctx, "stories", args.storyIds),
      ...await selectedStoriesBySlug(ctx, args.storySlugs),
    ]);
    const selectedChapters = deduplicateDocs([
      ...await selectedDocs(ctx, "chapters", args.chapterIds),
      ...await selectedChaptersByPath(ctx, args.chapterPaths),
    ]);
    const storiesById = new Map(selectedStories.map((story) => [String(story._id), story]));

    for (const chapter of selectedChapters) {
      const parent = await ctx.db.get(chapter.storyId as GenericId<"stories">);
      if (parent) storiesById.set(String(parent._id), parent as Doc);
    }

    const stories = [...storiesById.values()];
    const storyChapters = await chaptersForStories(
      ctx,
      new Set(selectedStories.map((story) => String(story._id))),
    );
    const chaptersById = new Map<string, Doc>();
    for (const chapter of [...storyChapters, ...selectedChapters]) {
      chaptersById.set(String(chapter._id), chapter);
    }

    if (chaptersById.size > EXPORT_CHAPTER_LIMIT) {
      throw new Error("EXPORT_LIMIT_EXCEEDED: selection expands beyond 100 chapters.");
    }

    const chapters = [];
    let remainingBlocks = EXPORT_BLOCK_LIMIT;
    for (const chapter of chaptersById.values()) {
      const blocks = await blocksFor(ctx, chapter._id, remainingBlocks);
      remainingBlocks -= blocks.length;
      chapters.push(chapterExport(chapter, blocks));
    }

    const result = {
      stories: stories.map(storyExport),
      chapters,
    };
    if (new TextEncoder().encode(JSON.stringify(result)).length > EXPORT_RESPONSE_BYTES) {
      throw new Error("EXPORT_LIMIT_EXCEEDED: exported content is larger than 250000 bytes.");
    }
    return result;
  },
});

export const create = mutationGeneric({
  args: { request: v.any() },
  handler: async (ctx, args) => {
    const { userId, identity } = await requireAuthorUser(ctx);
    const authorSubject = identity.subject;
    const request = parseChangeSetRequest(args.request);
    const checksum = changeSetRequestChecksum(request);
    const lookupKey = `${authorSubject.length}:${authorSubject}${request.idempotencyKey}`;
    const existing = await ctx.db
      .query("contentChangeSets")
      .withIndex("by_lookup_key", (query) => query.eq("lookupKey", lookupKey))
      .unique();

    if (existing) {
      if (existing.checksum !== checksum) {
        throw new Error("IDEMPOTENCY_CONFLICT: idempotency key was already used for another request.");
      }
      return detail(ctx, existing as Doc);
    }

    const agentLookupKey = agentTaskLookupKey(userId, request.idempotencyKey);
    const [agentStage, agentTask] = await Promise.all([
      ctx.db
        .query("contentChangeSets")
        .withIndex("by_lookup_key", (query) => query.eq("lookupKey", agentLookupKey))
        .unique(),
      ctx.db
        .query("agentTasks")
        .withIndex("by_lookup_key", (query) => query.eq("lookupKey", agentLookupKey))
        .unique(),
    ]);
    if (agentStage || agentTask) {
      throw new Error("IDEMPOTENCY_CONFLICT: idempotency key is reserved by an agent task.");
    }

    await enforceAuthorRateLimit(ctx, authorSubject, "createdAt", 20);

    const now = Date.now();
    const changeSetId = await ctx.db.insert("contentChangeSets", {
      authorSubject,
      lookupKey,
      idempotencyKey: request.idempotencyKey,
      checksum,
      label: request.label,
      schemaVersion: request.schemaVersion,
      status: "draft",
      createdAt: now,
    });
    for (const [order, operation] of request.operations.entries()) {
      await ctx.db.insert("contentChangeSetOperations", {
        changeSetId,
        order,
        operationId: operation.operationId,
        targetType: operation.target.type,
        targetId: operation.target.id,
        expectedRevision: operation.expectedRevision,
        patch: operation.patch,
      });
    }
    return detail(ctx, (await ctx.db.get(changeSetId)) as Doc);
  },
});

export const list = queryGeneric({
  args: {},
  handler: async (ctx) => {
    const { subject: authorSubject } = await requireAuthor(ctx);
    const rows = await ctx.db
      .query("contentChangeSets")
      .withIndex("by_author_created", (query) => query.eq("authorSubject", authorSubject))
      .order("desc")
      .take(EXPORT_SELECTION_LIMIT);
    return rows.map(changeSetSummary);
  },
});

export const get = queryGeneric({
  args: { changeSetId: v.id("contentChangeSets") },
  handler: async (ctx, args) => {
    const { subject: authorSubject } = await requireAuthor(ctx);
    return detail(ctx, await ownChangeSet(ctx, args.changeSetId, authorSubject));
  },
});

export const validate = mutationGeneric({
  args: { changeSetId: v.id("contentChangeSets") },
  handler: async (ctx, args) => {
    const { subject: authorSubject } = await requireAuthor(ctx);
    const changeSet = await ownChangeSet(ctx, args.changeSetId, authorSubject);
    if (changeSet.status === "applied") return detail(ctx, changeSet);
    if (changeSet.status === "superseded") {
      throw new Error("CHANGE_SET_SUPERSEDED: superseded change sets cannot be validated.");
    }
    if (changeSet.contractKind === "agent-package") {
      const packageJson = typeof changeSet.packageJson === "string"
        ? changeSet.packageJson
        : "";
      let contentPackage;
      try {
        contentPackage = parseAgentContentPackage(JSON.parse(packageJson));
      } catch {
        throw new Error("INVALID_STORED_PACKAGE: staged package is unavailable or invalid.");
      }
      const { userId } = await requireAuthorUser(ctx);
      const validation = await validateParsedAgentPackage(ctx, {
        authorId: userId,
        source: "author-cookie",
      }, contentPackage);
      const now = Date.now();
      await ctx.db.patch(args.changeSetId, {
        status: "validated",
        validatedAt: now,
        validation,
      });
      return detail(ctx, (await ctx.db.get(args.changeSetId)) as Doc);
    }

    const validation = await validateOperations(ctx, await operationsFor(ctx, args.changeSetId));
    const now = Date.now();
    for (const item of validation.operations) {
      await ctx.db.patch(item.operation._id, {
        before: item.before,
        after: item.after,
        validation: item.errors,
      });
    }
    await ctx.db.patch(args.changeSetId, {
      status: validation.ok ? "validated" : "draft",
      validatedAt: now,
      validation: { ok: validation.ok, errors: validation.errors },
    });
    return detail(ctx, (await ctx.db.get(args.changeSetId)) as Doc);
  },
});

export const apply = mutationGeneric({
  args: { changeSetId: v.id("contentChangeSets") },
  handler: async (ctx, args) => {
    const { subject: authorSubject } = await requireAuthor(ctx);
    const changeSet = await ownChangeSet(ctx, args.changeSetId, authorSubject);
    if (changeSet.status === "applied") return detail(ctx, changeSet);
    if (changeSet.contractKind === "agent-package") {
      if (changeSet.status !== "validated") {
        throw new Error("CHANGE_SET_NOT_VALIDATED: validate before apply.");
      }
      const packageJson = typeof changeSet.packageJson === "string"
        ? changeSet.packageJson
        : "";
      let contentPackage;
      try {
        contentPackage = parseAgentContentPackage(JSON.parse(packageJson));
      } catch {
        throw new Error("INVALID_STORED_PACKAGE: staged package is unavailable or invalid.");
      }
      const { userId } = await requireAuthorUser(ctx);
      const result = await executeStoredAgentPackage(ctx, {
        authorId: userId,
        source: "author-cookie",
      }, contentPackage, args.changeSetId);
      const now = Date.now();
      await ctx.db.patch(args.changeSetId, {
        status: "applied",
        appliedAt: now,
        result,
      });
      return detail(ctx, (await ctx.db.get(args.changeSetId)) as Doc);
    }
    if (changeSet.status !== "validated") {
      throw new Error("CHANGE_SET_NOT_VALIDATED: validate before apply.");
    }
    await enforceAuthorRateLimit(ctx, authorSubject, "appliedAt", 10);

    const validation = await validateOperations(ctx, await operationsFor(ctx, args.changeSetId));
    if (!validation.ok) {
      throw new Error(`CHANGE_SET_CONFLICT: ${validation.errors.join(" ")}`);
    }

    const now = Date.now();
    const results: { operationId: string; targetId: string; revision: number }[] = [];
    for (const item of validation.operations) {
      if (!item.target) continue;
      const { operation, target, before, after } = item;
      const appliedRevision = revision(target) + 1;
      if (operation.targetType === "story") {
        await ctx.db.patch(target._id, { ...operation.patch, updatedAt: now, revision: appliedRevision });
      } else {
        const patch = { ...operation.patch };
        delete patch.bodyMarkdown;
        await ctx.db.patch(target._id, { ...patch, updatedAt: now, revision: appliedRevision });
        if (typeof operation.patch.bodyMarkdown === "string") {
          const blocks = markdownToBlocks(operation.patch.bodyMarkdown);
          await replaceBlocks(ctx, target, blocks, now);
          await ctx.db.patch(target._id, { wordCount: countSerializedWords(blocks) });
        }
      }
      await ctx.db.patch(operation._id, { before, after, validation: [], appliedRevision });
      results.push({ operationId: String(operation.operationId), targetId: String(operation.targetId), revision: appliedRevision });
    }
    await ctx.db.patch(args.changeSetId, {
      status: "applied",
      appliedAt: now,
      result: { ok: true, operations: results },
    });
    return detail(ctx, (await ctx.db.get(args.changeSetId)) as Doc);
  },
});

type ValidationItem = {
  operation: OperationDoc;
  target: Doc | null;
  before: unknown;
  after: unknown;
  errors: string[];
};

async function validateOperations(ctx: MutationCtx, operations: OperationDoc[]) {
  const items: ValidationItem[] = [];
  for (const operation of operations) {
    const target = await targetForOperation(ctx, operation);
    const itemErrors: string[] = [];
    if (!target) {
      itemErrors.push("TARGET_NOT_FOUND");
    } else if (revision(target) !== operation.expectedRevision) {
      itemErrors.push("REVISION_CONFLICT");
    } else if (typeof operation.patch.slug === "string") {
      if (await hasSlugConflict(ctx, operation, target)) itemErrors.push("SLUG_CONFLICT");
    } else if (operation.targetType === "chapter" && typeof operation.patch.bodyMarkdown === "string") {
      try {
        markdownToBlocks(operation.patch.bodyMarkdown);
      } catch (error) {
        itemErrors.push(error instanceof Error ? error.message.split(":")[0] : "INVALID_PROSE");
      }
    }

    const blocks = target && operation.targetType === "chapter" ? await blocksFor(ctx, target._id) : [];
    const before = !target ? null : operation.targetType === "story" ? storyExport(target) : chapterExport(target, blocks);
    const after = target ? projected(operation, target, blocks) : null;
    items.push({ operation, target, before, after, errors: itemErrors });
  }
  addProjectedSlugConflicts(items);
  const errors = items.flatMap((item) => item.errors);
  return { ok: errors.length === 0, errors, operations: items };
}

function addProjectedSlugConflicts(items: ValidationItem[]) {
  const projectedSlugs = new Map<string, ValidationItem>();
  for (const item of items) {
    const { operation, target } = item;
    if (!target || typeof operation.patch.slug !== "string") continue;
    const key = operation.targetType === "story"
      ? `story:${operation.patch.slug}`
      : `chapter:${String(target.storyId)}:${operation.patch.slug}`;
    const previous = projectedSlugs.get(key);
    if (!previous) {
      projectedSlugs.set(key, item);
      continue;
    }
    if (!previous.errors.includes("SLUG_CONFLICT")) previous.errors.push("SLUG_CONFLICT");
    if (!item.errors.includes("SLUG_CONFLICT")) item.errors.push("SLUG_CONFLICT");
  }
}

async function targetForOperation(
  ctx: MutationCtx,
  operation: OperationDoc,
): Promise<Doc | null> {
  if (operation.targetType === "story") {
    const id = ctx.db.normalizeId("stories", String(operation.targetId));
    return id ? ((await ctx.db.get(id)) as Doc | null) : null;
  }
  const id = ctx.db.normalizeId("chapters", String(operation.targetId));
  return id ? ((await ctx.db.get(id)) as Doc | null) : null;
}

async function hasSlugConflict(
  ctx: MutationCtx,
  operation: OperationDoc,
  target: Doc,
) {
  if (operation.targetType === "story") {
    const stories = await ctx.db.query("stories").withIndex("by_slug", (query) => query.eq("slug", operation.patch.slug)).collect();
    return stories.some((candidate) => String(candidate._id) !== String(target._id));
  }
  const chapters = await ctx.db
    .query("chapters")
    .withIndex("by_story_slug", (query) =>
      query.eq("storyId", target.storyId as GenericId<"stories">),
    )
    .collect();
  return chapters.some((candidate) =>
    String(candidate._id) !== String(target._id) && candidate.slug === operation.patch.slug,
  );
}

function projected(operation: OperationDoc, target: Doc, blocks: Doc[]) {
  if (operation.targetType === "story") {
    return { ...storyExport(target), ...operation.patch, revision: revision(target) + 1 };
  }
  const chapter = chapterExport(target, blocks);
  const proposedMarkdown = typeof operation.patch.bodyMarkdown === "string"
    ? blocksToMarkdown(markdownToBlocks(operation.patch.bodyMarkdown))
    : chapter.bodyMarkdown;
  return {
    ...chapter,
    ...operation.patch,
    bodyMarkdown: proposedMarkdown,
    revision: revision(target) + 1,
  };
}

async function replaceBlocks(
  ctx: MutationCtx,
  chapter: Doc,
  blocks: ReturnType<typeof markdownToBlocks>,
  now: number,
) {
  for (const block of await blocksFor(ctx, chapter._id)) await ctx.db.delete(block._id);
  for (const [index, block] of blocks.entries()) {
    const base = {
      chapterId: chapter._id as GenericId<"chapters">,
      storyId: chapter.storyId as GenericId<"stories">,
      sortOrder: index + 1,
      kind: block.type,
      createdAt: now,
      updatedAt: now,
    };
    if (block.type === "sceneBreak") {
      await ctx.db.insert("chapterBlocks", base);
    } else {
      await ctx.db.insert("chapterBlocks", {
        ...base,
        text: block.text,
        ...(block.spans?.length ? { spans: block.spans } : {}),
      });
    }
  }
}

async function detail(ctx: QueryCtx | MutationCtx, row: Doc) {
  return {
    ...changeSetSummary(row),
    validation: row.validation,
    result: row.result,
    package: typeof row.packageJson === "string"
      ? safeStoredPackage(row.packageJson)
      : undefined,
    operations: (await operationsFor(ctx, row._id)).map(operationDto),
  };
}

function changeSetSummary(row: Doc) {
  return {
    id: String(row._id),
    contractKind: row.contractKind ?? "legacy-update",
    label: row.label,
    schemaVersion: row.schemaVersion,
    status: row.status,
    createdAt: row.createdAt,
    validatedAt: row.validatedAt,
    appliedAt: row.appliedAt,
  };
}

function safeStoredPackage(value: string) {
  try {
    return parseAgentContentPackage(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function operationDto(row: OperationDoc) {
  return {
    id: String(row._id),
    order: row.order,
    operationId: row.operationId,
    targetType: row.targetType,
    targetId: row.targetId,
    expectedRevision: row.expectedRevision,
    patch: row.patch,
    before: row.before,
    after: row.after,
    validation: row.validation,
    appliedRevision: row.appliedRevision,
  };
}

async function operationsFor(ctx: QueryCtx | MutationCtx, id: GenericId<string>) {
  return (await ctx.db
    .query("contentChangeSetOperations")
    .withIndex("by_change_set_order", (query) => query.eq("changeSetId", id))
    .collect()) as OperationDoc[];
}

async function blocksFor(
  ctx: QueryCtx | MutationCtx,
  chapterId: GenericId<string>,
  limit?: number,
) {
  const query = ctx.db
    .query("chapterBlocks")
    .withIndex("by_chapter_order", (builder) => builder.eq("chapterId", chapterId));
  const blocks = await (limit === undefined ? query.collect() : query.take(limit + 1)) as Doc[];
  if (limit !== undefined && blocks.length > limit) {
    throw new Error("EXPORT_LIMIT_EXCEEDED: selection expands beyond 1000 prose blocks.");
  }
  return blocks;
}

async function chaptersForStories(ctx: QueryCtx, storyIds: Set<string>) {
  const chapters: Doc[] = [];
  for (const storyId of storyIds) {
    const id = ctx.db.normalizeId("stories", storyId);
    if (!id) continue;
    const remaining = EXPORT_CHAPTER_LIMIT - chapters.length;
    const group = await ctx.db
      .query("chapters")
      .withIndex("by_story_order", (query) => query.eq("storyId", id))
      .take(remaining + 1) as Doc[];
    if (group.length > remaining) {
      throw new Error("EXPORT_LIMIT_EXCEEDED: selection expands beyond 100 chapters.");
    }
    chapters.push(...group);
  }
  return chapters;
}

async function selectedDocs(ctx: QueryCtx, table: "stories" | "chapters", ids?: string[]) {
  if (!ids?.length) return [] as Doc[];
  return Promise.all(ids.map(async (rawId) => {
    const id = ctx.db.normalizeId(table, rawId);
    const document = id ? ((await ctx.db.get(id)) as Doc | null) : null;
    if (!document) throw new Error(`TARGET_NOT_FOUND: ${table} id ${rawId} was not found.`);
    return document;
  }));
}

async function ownChangeSet(ctx: QueryCtx | MutationCtx, id: GenericId<"contentChangeSets">, authorSubject: string) {
  const row = (await ctx.db.get(id)) as Doc | null;
  if (!row || row.authorSubject !== authorSubject) {
    throw new Error("CHANGE_SET_NOT_FOUND: change set was not found.");
  }
  return row;
}

function storyExport(story: Doc) {
  return {
    id: String(story._id), revision: revision(story), title: story.title, slug: story.slug,
    subtitle: story.subtitle ?? "", synopsis: story.synopsis, status: story.status,
    publishedAt: story.publishedAt, latestPublishedAt: story.latestPublishedAt,
  };
}

function chapterExport(chapter: Doc, blocks: Doc[]) {
  const serialized: SerializedChapterBlock[] = blocks.map((block) => {
    if (block.kind === "sceneBreak") {
      return { type: "sceneBreak" };
    }
    const spans = richTextSpans(block.spans);
    const text = spans?.length
      ? spans.map((span) => span.text).join("")
      : String(block.text ?? "");
    return block.kind === "blockquote"
      ? { type: "blockquote", text, ...(spans?.length ? { spans } : {}) }
      : { type: "paragraph", text, ...(spans?.length ? { spans } : {}) };
  });
  return {
    id: String(chapter._id), revision: revision(chapter), storyId: String(chapter.storyId),
    title: chapter.title, slug: chapter.slug, summary: chapter.summary ?? "",
    status: chapter.status, sortOrder: chapter.sortOrder,
    scheduledFor: chapter.scheduledFor, publishedAt: chapter.publishedAt,
    bodyMarkdown: blocksToMarkdown(serialized),
  };
}

function richTextSpans(value: unknown): RichTextSpan[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const spans: RichTextSpan[] = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") return undefined;
    const span = candidate as { text?: unknown; marks?: unknown };
    if (typeof span.text !== "string") return undefined;
    const marks = Array.isArray(span.marks)
      ? span.marks.filter(
          (mark): mark is "bold" | "italic" =>
            mark === "bold" || mark === "italic",
        )
      : undefined;
    spans.push(marks?.length ? { text: span.text, marks } : { text: span.text });
  }
  return spans;
}

function revision(doc: Doc) {
  return typeof doc.revision === "number" ? doc.revision : 0;
}

function assertSelectionLimit(args: {
  storyIds?: string[];
  storySlugs?: string[];
  chapterIds?: string[];
  chapterPaths?: string[];
}) {
  const total = Object.values(args).reduce((count, values) => count + (values?.length ?? 0), 0);
  if (total === 0 || total > EXPORT_SELECTION_LIMIT) {
    throw new Error("EXPORT_SELECTION_REQUIRED: select between 1 and 100 stories or chapters.");
  }
}

async function selectedStoriesBySlug(ctx: QueryCtx, slugs?: string[]) {
  if (!slugs?.length) return [] as Doc[];
  const stories: Doc[] = [];
  for (const slug of slugs) {
    const matches = await ctx.db
      .query("stories")
      .withIndex("by_slug", (query) => query.eq("slug", slug))
      .collect() as Doc[];
    if (matches.length !== 1) throw new Error(`TARGET_NOT_FOUND: story slug ${slug} was not found uniquely.`);
    stories.push(matches[0]);
  }
  return stories;
}

async function selectedChaptersByPath(ctx: QueryCtx, paths?: string[]) {
  if (!paths?.length) return [] as Doc[];
  const chapters: Doc[] = [];
  for (const path of paths) {
    const [storySlug, chapterSlug, ...rest] = path.split("/");
    if (!storySlug || !chapterSlug || rest.length) {
      throw new Error("INVALID_EXPORT_SELECTOR: chapter must use story-slug/chapter-slug.");
    }
    const [story] = await selectedStoriesBySlug(ctx, [storySlug]);
    const matches = (await ctx.db
      .query("chapters")
      .withIndex("by_story_slug", (query) =>
        query.eq("storyId", story._id as GenericId<"stories">),
      )
      .collect() as Doc[]).filter((chapter) => chapter.slug === chapterSlug);
    if (matches.length !== 1) throw new Error(`TARGET_NOT_FOUND: chapter path ${path} was not found uniquely.`);
    chapters.push(matches[0]);
  }
  return chapters;
}

function deduplicateDocs(documents: Doc[]) {
  return [...new Map(documents.map((document) => [String(document._id), document])).values()];
}

async function requireAuthor(ctx: QueryCtx | MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("AUTH_REQUIRED: author sign-in is required.");
  if (!allowed(identity)) throw new Error("AUTHOR_REQUIRED: signed-in user is not the configured author.");
  return identity;
}

function allowed(identity: UserIdentity) {
  const subjectAllowlist = envList(
    "ANGST_SLOP_AUTHOR_CLERK_USER_ID",
    "ANGST_SLOP_AUTHOR_CLERK_USER_IDS",
  );
  const emailAllowlist = envList(
    "ANGST_SLOP_AUTHOR_EMAIL",
    "ANGST_SLOP_AUTHOR_EMAILS",
  ).map((email) => email.toLowerCase());
  const email = identity.email?.toLowerCase();
  return subjectAllowlist.includes(identity.subject)
    || (email ? emailAllowlist.includes(email) : false);
}

function envList(...names: string[]) {
  return names.flatMap((name) =>
    (process.env[name] ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(isConfiguredEnvValue),
  );
}

function isConfiguredEnvValue(value: string) {
  const lower = value.toLowerCase();
  return Boolean(
    value
      && !lower.includes("replace_")
      && !lower.includes("your-")
      && !lower.includes("your_"),
  );
}

async function enforceAuthorRateLimit(
  ctx: MutationCtx,
  authorSubject: string,
  timestamp: "createdAt" | "appliedAt",
  limit: number,
) {
  const cutoff = Date.now() - 60_000;
  const recent = timestamp === "createdAt"
    ? await ctx.db
        .query("contentChangeSets")
        .withIndex("by_author_created", (query) => query.eq("authorSubject", authorSubject))
        .order("desc")
        .take(limit) as Doc[]
    : await ctx.db
        .query("contentChangeSets")
        .withIndex("by_author_applied", (query) => query.eq("authorSubject", authorSubject))
        .order("desc")
        .take(limit) as Doc[];
  const count = recent.filter((row) => typeof row[timestamp] === "number" && row[timestamp] >= cutoff).length;
  if (count >= limit) {
    throw new Error("RATE_LIMITED: retry this author operation in one minute.");
  }
}
