import type { GenericDataModel, GenericMutationCtx } from "convex/server";
import type { GenericId, Value } from "convex/values";
import {
  normalizeEditorialMarkdown,
  type EditorialMarkdownError,
} from "../src/lib/editorial-markdown";
import type {
  AgentResourceType,
  AgentWriteCommand,
  ResourceRef,
} from "../src/lib/agent-write";
import type {
  AgentTaskAffectedRecord,
  AgentTaskJson,
  AgentTaskRecoveryRecord,
} from "./agentTasks";

type MutationCtx = GenericMutationCtx<GenericDataModel>;
type Doc = Record<string, unknown> & {
  _id: GenericId<string>;
  _creationTime: number;
};

const MAX_STORY_RELATIONSHIPS = 100;
const MAX_STORY_CHAPTERS = 100;
const MAX_CHAPTER_BLOCKS = 1_000;

export type AgentWriteActor = {
  authorId: GenericId<"users">;
};

export type AgentReferenceResolver = (
  resource: AgentResourceType,
  reference: ResourceRef,
) => GenericId<string>;

export type AgentCommandCompletion = {
  result: AgentTaskJson;
  affectedRecords: AgentTaskAffectedRecord[];
  recoveryRecords: AgentTaskRecoveryRecord[];
  produced?: { resource: AgentResourceType; id: GenericId<string> };
};

/**
 * Executes one already parsed routine command in its caller-owned transaction.
 * Authentication, idempotency, package ordering, and client-reference storage
 * stay in the caller; this layer owns exact IDs, revisions, and domain rules.
 */
export async function executeAgentEditorialCommand(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  command: AgentWriteCommand,
  resolve: AgentReferenceResolver = stableReferenceResolver(ctx),
): Promise<AgentCommandCompletion> {
  if (command.type === "taxonomy.ensure") {
    return ensureTaxonomy(ctx, actor, command.input);
  }
  if (command.type === "taxonomy.create") {
    return createTaxonomy(ctx, actor, command.input);
  }
  if (command.type === "taxonomy.update") {
    const id = resolve("taxonomy", command.input.target) as GenericId<"tags">;
    return updateTaxonomy(ctx, actor, id, command.input.expectedRevision!, command.input);
  }
  if (command.type === "series.create") {
    return createSeries(ctx, actor, command.input);
  }
  if (command.type === "series.update") {
    const id = resolve("series", command.input.target) as GenericId<"series">;
    return updateSeries(ctx, actor, id, command.input.expectedRevision!, command.input);
  }
  if (command.type === "story.create") {
    return createStory(ctx, actor, command.input, resolve);
  }
  if (command.type === "story.update") {
    const id = resolve("story", command.input.target) as GenericId<"stories">;
    return updateStory(ctx, actor, id, command.input.expectedRevision!, command.input);
  }
  if (command.type === "story.setRelationships") {
    const id = resolve("story", command.input.story) as GenericId<"stories">;
    return setStoryRelationships(
      ctx,
      actor,
      id,
      command.input.expectedRevision!,
      command.input.series,
      command.input.tags,
      command.input.warnings,
      resolve,
    );
  }
  if (command.type === "chapter.createDraft") {
    return createChapter(ctx, actor, command.input, resolve);
  }
  if (command.type === "chapter.updateContent") {
    const id = resolve("chapter", command.input.target) as GenericId<"chapters">;
    return updateChapter(ctx, actor, id, command.input.expectedRevision!, command.input);
  }
  return reorderChapters(ctx, actor, command.input, resolve);
}

export function stableReferenceResolver(ctx: MutationCtx): AgentReferenceResolver {
  return (resource, reference) => {
    if (!("id" in reference)) {
      throw new Error("INVALID_REFERENCE: unresolved package client reference.");
    }
    const table = tableForResource(resource);
    const id = ctx.db.normalizeId(table, reference.id);
    if (!id) throw new Error("INVALID_RESOURCE_ID: stable record ID is invalid.");
    return id;
  };
}

async function ensureTaxonomy(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  input: Extract<AgentWriteCommand, { type: "taxonomy.ensure" }>["input"],
) {
  const existing = await taxonomyBySlug(ctx, input.slug);
  if (existing) {
    if (stringField(existing, "kind") !== input.kind) {
      throw new Error("TAXONOMY_KIND_CONFLICT: taxonomy slug belongs to another kind.");
    }
    assertOwned(existing, actor);
    return {
      result: resourceResult("taxonomy", existing, false, false),
      affectedRecords: [],
      recoveryRecords: [],
      produced: { resource: "taxonomy" as const, id: existing._id },
    };
  }
  return createTaxonomy(ctx, actor, input);
}

async function createTaxonomy(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  input: Extract<AgentWriteCommand, { type: "taxonomy.create" }>["input"],
): Promise<AgentCommandCompletion> {
  if (await taxonomyBySlug(ctx, input.slug)) {
    throw new Error("SLUG_CONFLICT: taxonomy slug already exists.");
  }
  const now = Date.now();
  const id = await ctx.db.insert("tags", stripUndefined({
    authorId: actor.authorId,
    kind: input.kind,
    name: input.name,
    slug: input.slug,
    description: cleanOptional(input.description),
    authorNote: cleanOptional(input.authorNote),
    revision: 1,
    createdAt: now,
    updatedAt: now,
  }));
  return createdCompletion("taxonomy", id, {
    kind: input.kind,
    slug: input.slug,
    unpublished: true,
  });
}

async function updateTaxonomy(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  id: GenericId<"tags">,
  expectedRevision: number,
  input: Extract<AgentWriteCommand, { type: "taxonomy.update" }>["input"],
): Promise<AgentCommandCompletion> {
  const existing = await ownedDoc(ctx, "tags", id, actor, "TAXONOMY_NOT_FOUND");
  assertRevision(existing, expectedRevision);
  if (input.slug && input.slug !== stringField(existing, "slug")) {
    const conflict = await taxonomyBySlug(ctx, input.slug);
    if (conflict && String(conflict._id) !== String(id)) {
      throw new Error("SLUG_CONFLICT: taxonomy slug already exists.");
    }
  }
  const patch = cleanPatch({
    name: input.name,
    slug: input.slug,
    description: input.description,
    authorNote: input.authorNote,
  });
  return patchAggregate(ctx, "taxonomy", existing, patch);
}

async function createSeries(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  input: Extract<AgentWriteCommand, { type: "series.create" }>["input"],
): Promise<AgentCommandCompletion> {
  await assertSlugAvailable(ctx, "series", input.slug);
  const now = Date.now();
  const id = await ctx.db.insert("series", stripUndefined({
    authorId: actor.authorId,
    title: input.title,
    slug: input.slug,
    description: cleanOptional(input.description),
    status: "draft",
    sortOrder: now,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  }));
  return createdCompletion("series", id, { status: "draft", slug: input.slug });
}

async function updateSeries(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  id: GenericId<"series">,
  expectedRevision: number,
  input: Extract<AgentWriteCommand, { type: "series.update" }>["input"],
): Promise<AgentCommandCompletion> {
  const existing = await ownedDoc(ctx, "series", id, actor, "SERIES_NOT_FOUND");
  assertRevision(existing, expectedRevision);
  if (input.slug && input.slug !== stringField(existing, "slug")) {
    await assertSlugAvailable(ctx, "series", input.slug, id);
  }
  return patchAggregate(ctx, "series", existing, cleanPatch({
    title: input.title,
    slug: input.slug,
    description: input.description,
  }));
}

async function createStory(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  input: Extract<AgentWriteCommand, { type: "story.create" }>["input"],
  resolve: AgentReferenceResolver,
): Promise<AgentCommandCompletion> {
  await assertSlugAvailable(ctx, "stories", input.slug);
  const seriesId = input.series === null || input.series === undefined
    ? undefined
    : resolve("series", input.series) as GenericId<"series">;
  if (seriesId) await ownedDoc(ctx, "series", seriesId, actor, "SERIES_NOT_FOUND");
  const tagIds = await validateTaxonomyRefs(ctx, actor, input.tags ?? [], "tag", resolve);
  const warningTagIds = await validateTaxonomyRefs(
    ctx,
    actor,
    input.warnings ?? [],
    "warning",
    resolve,
  );
  const now = Date.now();
  const id = await ctx.db.insert("stories", stripUndefined({
    authorId: actor.authorId,
    seriesId,
    title: input.title,
    slug: input.slug,
    subtitle: cleanOptional(input.subtitle),
    synopsis: input.synopsis,
    status: "draft",
    featured: input.featured ?? false,
    tagIds,
    warningTagIds,
    sortOrder: now,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  }));
  await rewriteStoryTags(ctx, id, tagIds, warningTagIds, now);
  return createdCompletion("story", id, {
    status: "draft",
    slug: input.slug,
    seriesId: seriesId ? String(seriesId) : null,
  });
}

async function updateStory(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  id: GenericId<"stories">,
  expectedRevision: number,
  input: Extract<AgentWriteCommand, { type: "story.update" }>["input"],
): Promise<AgentCommandCompletion> {
  const existing = await ownedDoc(ctx, "stories", id, actor, "STORY_NOT_FOUND");
  assertRevision(existing, expectedRevision);
  if (input.slug && input.slug !== stringField(existing, "slug")) {
    await assertSlugAvailable(ctx, "stories", input.slug, id);
  }
  return patchAggregate(ctx, "story", existing, cleanPatch({
    title: input.title,
    slug: input.slug,
    subtitle: input.subtitle,
    synopsis: input.synopsis,
    featured: input.featured,
  }));
}

async function setStoryRelationships(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  id: GenericId<"stories">,
  expectedRevision: number,
  series: ResourceRef | null,
  tags: ResourceRef[],
  warnings: ResourceRef[],
  resolve: AgentReferenceResolver,
): Promise<AgentCommandCompletion> {
  const existing = await ownedDoc(ctx, "stories", id, actor, "STORY_NOT_FOUND");
  assertRevision(existing, expectedRevision);
  const seriesId = series === null
    ? undefined
    : resolve("series", series) as GenericId<"series">;
  if (seriesId) await ownedDoc(ctx, "series", seriesId, actor, "SERIES_NOT_FOUND");
  const tagIds = await validateTaxonomyRefs(ctx, actor, tags, "tag", resolve);
  const warningTagIds = await validateTaxonomyRefs(ctx, actor, warnings, "warning", resolve);
  const patch = {
    seriesId,
    tagIds,
    warningTagIds,
  };
  if (sameRelations(existing, patch)) {
    return unchangedCompletion("story", existing);
  }
  const now = Date.now();
  await ctx.db.patch(id, {
    ...patch,
    revision: revisionOf(existing) + 1,
    updatedAt: now,
  });
  await rewriteStoryTags(ctx, id, tagIds, warningTagIds, now);
  return updatedCompletion("story", existing);
}

async function createChapter(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  input: Extract<AgentWriteCommand, { type: "chapter.createDraft" }>["input"],
  resolve: AgentReferenceResolver,
): Promise<AgentCommandCompletion> {
  const storyId = resolve("story", input.story) as GenericId<"stories">;
  await ownedDoc(ctx, "stories", storyId, actor, "STORY_NOT_FOUND");
  await assertChapterSlugAvailable(ctx, storyId, input.slug);
  const prose = normalizeProse(input.bodyMarkdown);
  const chapters = await chaptersForStory(ctx, storyId);
  const now = Date.now();
  const id = await ctx.db.insert("chapters", stripUndefined({
    storyId,
    authorId: actor.authorId,
    title: input.title,
    slug: input.slug,
    summary: cleanOptional(input.summary),
    status: "draft",
    sortOrder: nextChapterSortOrder(chapters),
    wordCount: prose.wordCount,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  }));
  await rewriteChapterBlocks(ctx, id, storyId, prose.blocks, now);
  return createdCompletion("chapter", id, {
    status: "draft",
    storyId: String(storyId),
    slug: input.slug,
  });
}

async function updateChapter(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  id: GenericId<"chapters">,
  expectedRevision: number,
  input: Extract<AgentWriteCommand, { type: "chapter.updateContent" }>["input"],
): Promise<AgentCommandCompletion> {
  const existing = await ownedDoc(ctx, "chapters", id, actor, "CHAPTER_NOT_FOUND");
  assertRevision(existing, expectedRevision);
  const storyId = idField(existing, "storyId") as GenericId<"stories">;
  await ownedDoc(ctx, "stories", storyId, actor, "STORY_NOT_FOUND");
  if (input.slug && input.slug !== stringField(existing, "slug")) {
    await assertChapterSlugAvailable(ctx, storyId, input.slug, id);
  }
  const beforeBlocks = await chapterBlocks(ctx, id);
  const prose = input.bodyMarkdown === undefined ? undefined : normalizeProse(input.bodyMarkdown);
  const patch = cleanPatch({
    title: input.title,
    slug: input.slug,
    summary: input.summary,
    wordCount: prose?.wordCount,
  });
  const blocksChanged = prose ? !sameBlocks(beforeBlocks, prose.blocks) : false;
  if (samePatch(existing, patch) && !blocksChanged) {
    return unchangedCompletion("chapter", existing);
  }
  const before = { doc: snapshot(existing), blocks: beforeBlocks.map(snapshot) };
  const now = Date.now();
  await ctx.db.patch(id, {
    ...patch,
    revision: revisionOf(existing) + 1,
    updatedAt: now,
  });
  if (prose) await rewriteChapterBlocks(ctx, id, storyId, prose.blocks, now);
  return updatedCompletion("chapter", existing, before);
}

async function reorderChapters(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  input: Extract<AgentWriteCommand, { type: "chapter.reorder" }>["input"],
  resolve: AgentReferenceResolver,
): Promise<AgentCommandCompletion> {
  const storyId = resolve("story", input.story) as GenericId<"stories">;
  await ownedDoc(ctx, "stories", storyId, actor, "STORY_NOT_FOUND");
  const current = await chaptersForStory(ctx, storyId);
  const requested = input.chapters.map((entry) => ({
    id: resolve("chapter", entry.chapter) as GenericId<"chapters">,
    expectedRevision: entry.expectedRevision!,
  }));
  if (current.length !== requested.length) {
    throw new Error("ORDER_MISMATCH: every chapter must be included.");
  }
  const byId = new Map(current.map((chapter) => [String(chapter._id), chapter]));
  for (const entry of requested) {
    const chapter = byId.get(String(entry.id));
    if (!chapter || idField(chapter, "storyId") !== String(storyId)) {
      throw new Error("ORDER_MISMATCH: ordered chapter does not belong to the story.");
    }
    assertOwned(chapter, actor);
    assertRevision(chapter, entry.expectedRevision);
  }
  const affectedRecords: AgentTaskAffectedRecord[] = [];
  const recoveryRecords: AgentTaskRecoveryRecord[] = [];
  const now = Date.now();
  for (let index = 0; index < requested.length; index += 1) {
    const chapter = byId.get(String(requested[index].id))!;
    const sortOrder = index + 1;
    if (numberField(chapter, "sortOrder") === sortOrder) continue;
    await ctx.db.patch(chapter._id, {
      sortOrder,
      revision: revisionOf(chapter) + 1,
      updatedAt: now,
    });
    affectedRecords.push(affected("chapter", chapter, false));
    recoveryRecords.push(recoveryBefore("chapter", chapter));
  }
  return {
    result: {
      resource: "chapter",
      storyId: String(storyId),
      orderedIds: requested.map((entry) => String(entry.id)),
      changed: affectedRecords.length > 0,
    },
    affectedRecords,
    recoveryRecords,
  };
}

async function patchAggregate(
  ctx: MutationCtx,
  resource: AgentResourceType,
  existing: Doc,
  patch: Record<string, unknown>,
): Promise<AgentCommandCompletion> {
  if (samePatch(existing, patch)) return unchangedCompletion(resource, existing);
  await ctx.db.patch(existing._id, {
    ...patch,
    revision: revisionOf(existing) + 1,
    updatedAt: Date.now(),
  });
  return updatedCompletion(resource, existing);
}

function createdCompletion(
  resource: AgentResourceType,
  id: GenericId<string>,
  safety: Record<string, AgentTaskJson>,
): AgentCommandCompletion {
  return {
    result: { resource, id: String(id), revision: 1, created: true, changed: true },
    affectedRecords: [{ resource, id: String(id), created: true, resultingRevision: 1 }],
    recoveryRecords: [{ resource, id: String(id), created: true, safety }],
    produced: { resource, id },
  };
}

function updatedCompletion(
  resource: AgentResourceType,
  existing: Doc,
  before: Record<string, AgentTaskJson> = snapshot(existing),
): AgentCommandCompletion {
  return {
    result: resourceResult(resource, existing, false, true),
    affectedRecords: [affected(resource, existing, false)],
    recoveryRecords: [{
      resource,
      id: String(existing._id),
      created: false,
      before,
    }],
  };
}

function unchangedCompletion(resource: AgentResourceType, existing: Doc): AgentCommandCompletion {
  return {
    result: resourceResult(resource, existing, false, false),
    affectedRecords: [],
    recoveryRecords: [],
  };
}

function resourceResult(
  resource: AgentResourceType,
  existing: Doc,
  created: boolean,
  changed: boolean,
) {
  return {
    resource,
    id: String(existing._id),
    revision: revisionOf(existing) + (changed ? 1 : 0),
    created,
    changed,
  };
}

function affected(
  resource: AgentResourceType,
  existing: Doc,
  created: false,
): AgentTaskAffectedRecord {
  return {
    resource,
    id: String(existing._id),
    created,
    beforeRevision: revisionOf(existing),
    resultingRevision: revisionOf(existing) + 1,
  };
}

function recoveryBefore(
  resource: AgentResourceType,
  existing: Doc,
): AgentTaskRecoveryRecord {
  return { resource, id: String(existing._id), created: false, before: snapshot(existing) };
}

async function validateTaxonomyRefs(
  ctx: MutationCtx,
  actor: AgentWriteActor,
  refs: ResourceRef[],
  expected: "tag" | "warning",
  resolve: AgentReferenceResolver,
) {
  const ids: GenericId<"tags">[] = [];
  for (const ref of refs) {
    const id = resolve("taxonomy", ref) as GenericId<"tags">;
    const tag = await ownedDoc(ctx, "tags", id, actor, "TAXONOMY_NOT_FOUND");
    const kind = stringField(tag, "kind");
    if (expected === "warning" ? kind !== "warning" : kind === "warning") {
      throw new Error(
        expected === "warning"
          ? "TAXONOMY_KIND_MISMATCH: warning relationships require warning taxonomy."
          : "TAXONOMY_KIND_MISMATCH: tag relationships require genre or trope taxonomy.",
      );
    }
    ids.push(id);
  }
  return ids;
}

async function rewriteStoryTags(
  ctx: MutationCtx,
  storyId: GenericId<"stories">,
  tagIds: GenericId<"tags">[],
  warningTagIds: GenericId<"tags">[],
  now: number,
) {
  const current = await ctx.db
    .query("storyTags")
    .withIndex("by_story", (query) => query.eq("storyId", storyId))
    .take(MAX_STORY_RELATIONSHIPS + 1) as Doc[];
  if (current.length > MAX_STORY_RELATIONSHIPS) {
    throw new Error("RELATIONSHIP_LIMIT_EXCEEDED: story has too many existing taxonomy links.");
  }
  for (const row of current) await ctx.db.delete(row._id);
  for (const tagId of tagIds) {
    const tag = await ctx.db.get(tagId) as Doc;
    await ctx.db.insert("storyTags", {
      storyId,
      tagId,
      tagKind: stringField(tag, "kind") as "genre" | "trope",
      createdAt: now,
    });
  }
  for (const tagId of warningTagIds) {
    await ctx.db.insert("storyTags", { storyId, tagId, tagKind: "warning", createdAt: now });
  }
}

async function rewriteChapterBlocks(
  ctx: MutationCtx,
  chapterId: GenericId<"chapters">,
  storyId: GenericId<"stories">,
  blocks: ReturnType<typeof normalizeEditorialMarkdown>["blocks"],
  now: number,
) {
  const current = await chapterBlocks(ctx, chapterId);
  for (const block of current) await ctx.db.delete(block._id);
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    await ctx.db.insert("chapterBlocks", stripUndefined({
      chapterId,
      storyId,
      sortOrder: index + 1,
      kind: block.type,
      text: block.type === "sceneBreak" ? undefined : block.text,
      spans: block.type === "sceneBreak" ? undefined : block.spans,
      createdAt: now,
      updatedAt: now,
    }));
  }
}

function normalizeProse(markdown: string) {
  try {
    const normalized = normalizeEditorialMarkdown(markdown);
    const text = normalized.blocks
      .filter((block) => block.type !== "sceneBreak")
      .map((block) => block.text)
      .join(" ");
    return {
      ...normalized,
      wordCount: text.trim() ? text.trim().split(/\s+/u).length : 0,
    };
  } catch (error) {
    const code = (error as EditorialMarkdownError).code;
    throw new Error(`${code === "LIMIT_EXCEEDED" ? "LIMIT_EXCEEDED" : "INVALID_MARKDOWN"}: invalid chapter prose.`);
  }
}

async function chapterBlocks(ctx: MutationCtx, chapterId: GenericId<"chapters">) {
  const blocks = await ctx.db
    .query("chapterBlocks")
    .withIndex("by_chapter_order", (query) => query.eq("chapterId", chapterId))
    .take(MAX_CHAPTER_BLOCKS + 1) as Doc[];
  if (blocks.length > MAX_CHAPTER_BLOCKS) {
    throw new Error("CHAPTER_PROSE_LIMIT_EXCEEDED: chapter has too many prose blocks.");
  }
  return blocks;
}

async function chaptersForStory(ctx: MutationCtx, storyId: GenericId<"stories">) {
  const chapters = await ctx.db
    .query("chapters")
    .withIndex("by_story_order", (query) => query.eq("storyId", storyId))
    .take(MAX_STORY_CHAPTERS + 1) as Doc[];
  if (chapters.length > MAX_STORY_CHAPTERS) {
    throw new Error("CHAPTER_LIMIT_EXCEEDED: story has too many chapters.");
  }
  return chapters;
}

async function taxonomyBySlug(ctx: MutationCtx, slug: string) {
  return await ctx.db
    .query("tags")
    .withIndex("by_slug", (query) => query.eq("slug", slug))
    .first() as Doc | null;
}

async function assertSlugAvailable(
  ctx: MutationCtx,
  table: "series" | "stories",
  slug: string,
  ownId?: GenericId<string>,
) {
  const existing = await ctx.db
    .query(table)
    .withIndex("by_slug", (query) => query.eq("slug", slug))
    .first() as Doc | null;
  if (existing && String(existing._id) !== String(ownId ?? "")) {
    throw new Error("SLUG_CONFLICT: slug already exists.");
  }
}

async function assertChapterSlugAvailable(
  ctx: MutationCtx,
  storyId: GenericId<"stories">,
  slug: string,
  ownId?: GenericId<"chapters">,
) {
  const matches = await ctx.db
    .query("chapters")
    .withIndex("by_story_slug", (query) => query.eq("storyId", storyId))
    .take(MAX_STORY_CHAPTERS + 1) as Doc[];
  if (matches.length > MAX_STORY_CHAPTERS) {
    throw new Error("CHAPTER_LIMIT_EXCEEDED: story has too many chapters.");
  }
  if (matches.some((chapter) =>
    stringField(chapter, "slug") === slug && String(chapter._id) !== String(ownId ?? "")
  )) {
    throw new Error("SLUG_CONFLICT: chapter slug already exists in this story.");
  }
}

async function ownedDoc(
  ctx: MutationCtx,
  table: "tags" | "series" | "stories" | "chapters",
  id: GenericId<string>,
  actor: AgentWriteActor,
  code: string,
) {
  const normalized = ctx.db.normalizeId(table, String(id));
  const doc = normalized ? await ctx.db.get(normalized) as Doc | null : null;
  if (!doc || idField(doc, "authorId") !== String(actor.authorId)) {
    throw new Error(`${code}: stable record was not found.`);
  }
  return doc;
}

function assertOwned(doc: Doc, actor: AgentWriteActor) {
  if (idField(doc, "authorId") !== String(actor.authorId)) {
    throw new Error("RESOURCE_NOT_FOUND: stable record was not found.");
  }
}

function assertRevision(doc: Doc, expected: number) {
  if (revisionOf(doc) !== expected) {
    throw new Error("REVISION_CONFLICT: record revision changed; refetch and retry.");
  }
}

function sameRelations(
  doc: Doc,
  next: { seriesId?: GenericId<"series">; tagIds: GenericId<"tags">[]; warningTagIds: GenericId<"tags">[] },
) {
  return (idField(doc, "seriesId") || undefined) === (next.seriesId ? String(next.seriesId) : undefined)
    && sameIds(idsField(doc, "tagIds"), next.tagIds.map(String))
    && sameIds(idsField(doc, "warningTagIds"), next.warningTagIds.map(String));
}

function sameIds(first: string[], second: string[]) {
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

function samePatch(doc: Doc, patch: Record<string, unknown>) {
  return Object.entries(patch).every(([key, value]) => {
    const normalized = value === "" ? undefined : value;
    return (doc[key] ?? undefined) === normalized;
  });
}

function sameBlocks(existing: Doc[], blocks: ReturnType<typeof normalizeEditorialMarkdown>["blocks"]) {
  const projected = existing.map((block) => ({
    type: stringField(block, "kind"),
    text: optionalString(block, "text"),
    spans: block.spans,
  }));
  const next = blocks.map((block) => ({
    type: block.type,
    text: block.type === "sceneBreak" ? undefined : block.text,
    spans: block.type === "sceneBreak" ? undefined : block.spans,
  }));
  return JSON.stringify(projected) === JSON.stringify(next);
}

function cleanPatch(value: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, item === "" ? undefined : item]),
  );
}

function cleanOptional(value: string | undefined) {
  return value ? value : undefined;
}

function nextChapterSortOrder(chapters: Doc[]) {
  return Math.max(0, ...chapters.map((chapter) => numberField(chapter, "sortOrder"))) + 1;
}

function snapshot(doc: Doc): Record<string, AgentTaskJson> {
  const output: Record<string, AgentTaskJson> = {};
  for (const [key, value] of Object.entries(doc)) {
    if (key === "_id" || key === "_creationTime" || value === undefined) continue;
    output[key] = jsonValue(value);
  }
  return output;
}

function jsonValue(value: unknown): AgentTaskJson {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return value;
  if (Array.isArray(value)) return value.map(jsonValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, jsonValue(item)]),
    );
  }
  throw new Error("INVALID_RECOVERY_STATE: record contains non-JSON state.");
}

function revisionOf(doc: Doc) {
  return Math.max(0, Math.floor(numberField(doc, "revision")));
}

function stringField(doc: Doc, key: string) {
  return typeof doc[key] === "string" ? doc[key] as string : "";
}

function optionalString(doc: Doc, key: string) {
  return typeof doc[key] === "string" ? doc[key] as string : undefined;
}

function numberField(doc: Doc, key: string) {
  return typeof doc[key] === "number" ? doc[key] as number : 0;
}

function idField(doc: Doc, key: string) {
  return typeof doc[key] === "string" ? doc[key] as string : "";
}

function idsField(doc: Doc, key: string) {
  return Array.isArray(doc[key]) ? (doc[key] as unknown[]).map(String) : [];
}

function tableForResource(resource: AgentResourceType) {
  if (resource === "taxonomy") return "tags";
  if (resource === "story") return "stories";
  if (resource === "chapter") return "chapters";
  return "series";
}

function stripUndefined(object: Record<string, unknown>) {
  const output: Record<string, Value> = {};
  for (const [key, value] of Object.entries(object)) {
    if (value !== undefined) output[key] = value as Value;
  }
  return output;
}
