import {
  internalMutationGeneric,
  internalQueryGeneric,
  mutationGeneric,
  queryGeneric,
} from "convex/server";
import type {
  GenericDataModel,
  GenericMutationCtx,
  GenericQueryCtx,
} from "convex/server";
import { v } from "convex/values";
import type { GenericId, Value } from "convex/values";
import { requireAuthorIdentity } from "./authorAuth";
import { resolveDelegatedActor, resolveMcpOauthActor } from "./agentSessions";
import type {
  AgentTaskAffectedRecord,
  AgentTaskJson,
  AgentTaskRecoveryRecord,
  AgentTaskResource,
  AgentTaskSource,
} from "./agentTasks";

type QueryCtx = GenericQueryCtx<GenericDataModel>;
type MutationCtx = GenericMutationCtx<GenericDataModel>;
type Doc = Record<string, unknown> & {
  _id: GenericId<string>;
  _creationTime: number;
};

export type AgentTaskRevertRequester = {
  authorId: GenericId<"users">;
  source: AgentTaskSource;
  agentSessionId?: GenericId<"agentSessions">;
};

type RestorePlan = {
  action: "restore";
  affected: AgentTaskAffectedRecord;
  current: Doc;
  before: Record<string, AgentTaskJson>;
  currentStoryTags?: Doc[];
  restoredStoryTags?: Array<{
    tagId: GenericId<"tags">;
    tagKind: "genre" | "trope" | "warning";
  }>;
  beforeBlocks?: Record<string, AgentTaskJson>[];
  currentBlocks?: Doc[];
};

type DeletePlan = {
  action: "delete";
  affected: AgentTaskAffectedRecord;
  current: Doc;
  safety: Record<string, AgentTaskJson>;
  currentStoryTags?: Doc[];
  currentBlocks?: Doc[];
};

type RevertPlan = RestorePlan | DeletePlan;

const MAX_RELATIONSHIPS = 100;
const MAX_CHAPTER_BLOCKS = 1_000;
const MAX_AFFECTED_RECORDS = 200;
const MAX_AUTHOR_STORIES_FOR_REFERENCE_CHECK = 1_000;

const RESOURCE_FIELDS: Record<AgentTaskResource, ReadonlySet<string>> = {
  taxonomy: new Set([
    "authorId", "kind", "name", "slug", "description", "authorNote",
    "createdAt", "updatedAt", "revision",
  ]),
  series: new Set([
    "authorId", "title", "slug", "description", "status", "sortOrder",
    "createdAt", "updatedAt", "revision",
  ]),
  story: new Set([
    "authorId", "seriesId", "coverAssetId", "title", "slug", "subtitle",
    "synopsis", "status", "featured", "tagIds", "warningTagIds", "sortOrder",
    "publishedAt", "latestPublishedAt", "createdAt", "updatedAt", "revision",
  ]),
  chapter: new Set([
    "storyId", "authorId", "title", "slug", "summary", "status", "sortOrder",
    "wordCount", "scheduledFor", "publishedAt", "createdAt", "updatedAt", "revision",
  ]),
};

const BLOCK_FIELDS = new Set([
  "chapterId", "storyId", "sortOrder", "kind", "spans", "text", "level",
  "createdAt", "updatedAt",
]);

export const latestTaskForAuthor = queryGeneric({
  args: {},
  handler: async (ctx) => {
    const identity = await requireAuthorIdentity(ctx);
    const author = await authorBySubject(ctx, identity.subject);
    return author
      ? latestTaskDto(await latestTask(ctx, author._id as GenericId<"users">))
      : null;
  },
});

export const latestTaskForDelegated = internalQueryGeneric({
  args: { deviceDigest: v.string() },
  handler: async (ctx, args) => {
    const actor = await resolveDelegatedActor(ctx, args.deviceDigest, ["content:read"]);
    return latestTaskDto(await latestTask(ctx, actor.authorId));
  },
});

export const latestTaskForMcpOauth = internalQueryGeneric({
  args: { authorSubject: v.string() },
  handler: async (ctx, args) => {
    const actor = await resolveMcpOauthActor(ctx, args.authorSubject, ["content:read"]);
    return latestTaskDto(await latestTask(ctx, actor.authorId));
  },
});

export const revertLatestTaskForAuthor = mutationGeneric({
  args: {},
  handler: async (ctx) => {
    const identity = await requireAuthorIdentity(ctx);
    const author = await authorBySubject(ctx, identity.subject);
    if (!author) revertConflict("no completed agent task is available");
    return revertLatestAgentTask(ctx, {
      authorId: author._id as GenericId<"users">,
      source: "author-cookie",
    });
  },
});

export const revertLatestTaskForDelegated = internalMutationGeneric({
  args: { deviceDigest: v.string() },
  handler: async (ctx, args) => {
    const actor = await resolveDelegatedActor(ctx, args.deviceDigest, ["content:write"]);
    return revertLatestAgentTask(ctx, {
      authorId: actor.authorId,
      source: "delegated",
      agentSessionId: actor.agentSessionId as GenericId<"agentSessions">,
    });
  },
});

export const revertLatestTaskForMcpOauth = internalMutationGeneric({
  args: { authorSubject: v.string() },
  handler: async (ctx, args) => {
    const actor = await resolveMcpOauthActor(ctx, args.authorSubject, ["content:write"]);
    return revertLatestAgentTask(ctx, {
      authorId: actor.authorId,
      source: "delegated",
    });
  },
});

/**
 * Restores or removes only the newest task in the caller-owned Convex
 * transaction. Every semantic failure is discovered while building the plan,
 * before the first patch, insert, or delete.
 */
export async function revertLatestAgentTask(
  ctx: MutationCtx,
  requester: AgentTaskRevertRequester,
) {
  const task = await latestTask(ctx, requester.authorId);
  if (!task || task.status !== "completed") {
    revertConflict("the newest agent task is not revertible");
  }

  const affected = parseAffectedRecords(task.affectedRecords);
  const recovery = parseRecovery(task.recoveryJson, affected);
  const plans: RevertPlan[] = [];
  for (const record of affected) {
    const recoveryRecord = recovery.get(recordKey(record.resource, record.id));
    if (!recoveryRecord) revertConflict("task recovery is incomplete");
    plans.push(await preflightRecord(ctx, requester.authorId, record, recoveryRecord));
  }

  const plansByRecord = new Map(
    plans.map((plan) => [recordKey(plan.affected.resource, plan.affected.id), plan]),
  );
  await assertPostRevertRoutingKeys(ctx, plans, plansByRecord);
  for (const plan of plans) {
    if (plan.action === "delete") {
      await assertNoExternalReferences(ctx, plan, plansByRecord);
    }
  }

  const now = Date.now();
  for (const plan of plans) {
    if (plan.action === "restore") await applyRestore(ctx, plan, now);
  }
  for (const resource of ["chapter", "story", "series", "taxonomy"] as const) {
    for (const plan of plans) {
      if (plan.action === "delete" && plan.affected.resource === resource) {
        await applyDelete(ctx, plan);
      }
    }
  }
  await ctx.db.patch(task._id, {
    status: "reverted",
    revertedAt: now,
    revertedByAuthorId: requester.authorId,
    revertedBySource: requester.source,
    revertedByAgentSessionId: requester.agentSessionId,
  });

  return {
    agentTaskId: String(task._id),
    status: "reverted" as const,
    revertedAt: now,
    affectedRecords: plans.map((plan) => ({
      resource: plan.affected.resource,
      id: plan.affected.id,
      action: plan.action === "restore" ? "restored" as const : "deleted" as const,
      ...(plan.action === "restore"
        ? { revision: plan.affected.resultingRevision + 1 }
        : {}),
    })),
  };
}

async function assertPostRevertRoutingKeys(
  ctx: MutationCtx,
  plans: RevertPlan[],
  plansByRecord: Map<string, RevertPlan>,
) {
  const desiredKeys = new Map<string, RestorePlan>();
  for (const plan of plans) {
    if (plan.action !== "restore") continue;
    const key = routingKey(plan.affected.resource, plan.before);
    if (!key || desiredKeys.has(key)) {
      revertConflict("restored records would have duplicate routing slugs");
    }
    desiredKeys.set(key, plan);
  }

  for (const [key, plan] of desiredKeys) {
    const matches = await currentRoutingMatches(ctx, plan);
    for (const candidate of matches) {
      if (String(candidate._id) === plan.affected.id) continue;
      const candidatePlan = plansByRecord.get(recordKey(
        plan.affected.resource,
        String(candidate._id),
      ));
      if (candidatePlan?.action === "delete") continue;
      if (candidatePlan?.action === "restore"
        && routingKey(candidatePlan.affected.resource, candidatePlan.before) !== key) {
        continue;
      }
      revertConflict("a restored routing slug has since been claimed");
    }
  }
}

async function currentRoutingMatches(ctx: MutationCtx, plan: RestorePlan) {
  const slug = stringField(plan.before, "slug");
  if (!slug) revertConflict("record snapshot routing slug is invalid");
  let matches: Doc[];
  if (plan.affected.resource === "taxonomy") {
    matches = await ctx.db
      .query("tags")
      .withIndex("by_slug", (query) => query.eq("slug", slug))
      .take(MAX_AFFECTED_RECORDS + 1) as Doc[];
  } else if (plan.affected.resource === "series") {
    matches = await ctx.db
      .query("series")
      .withIndex("by_slug", (query) => query.eq("slug", slug))
      .take(MAX_AFFECTED_RECORDS + 1) as Doc[];
  } else if (plan.affected.resource === "story") {
    matches = await ctx.db
      .query("stories")
      .withIndex("by_slug", (query) => query.eq("slug", slug))
      .take(MAX_AFFECTED_RECORDS + 1) as Doc[];
  } else {
    const storyIdValue = normalizedId(plan.before.storyId);
    const storyId = storyIdValue ? ctx.db.normalizeId("stories", storyIdValue) : null;
    if (!storyId) revertConflict("chapter snapshot routing parent is invalid");
    const chapters = await ctx.db
      .query("chapters")
      .withIndex("by_story_slug", (query) => query.eq("storyId", storyId))
      .take(MAX_AFFECTED_RECORDS + 1) as Doc[];
    if (chapters.length > MAX_AFFECTED_RECORDS) {
      revertConflict("chapter routing state exceeds the supported preflight bound");
    }
    matches = chapters.filter((chapter) => stringField(chapter, "slug") === slug);
  }
  if (matches.length > MAX_AFFECTED_RECORDS) {
    revertConflict("routing state exceeds the supported preflight bound");
  }
  return matches;
}

function routingKey(
  resource: AgentTaskResource,
  doc: Record<string, AgentTaskJson>,
) {
  const slug = stringField(doc, "slug");
  if (!slug) return "";
  if (resource !== "chapter") return `${resource}:${slug}`;
  const storyId = normalizedId(doc.storyId);
  return storyId ? `${resource}:${storyId}:${slug}` : "";
}

async function latestTask(ctx: QueryCtx, authorId: GenericId<"users">) {
  return await ctx.db
    .query("agentTasks")
    .withIndex("by_author_completed", (query) => query.eq("authorId", authorId))
    .order("desc")
    .first() as Doc | null;
}

async function authorBySubject(ctx: QueryCtx, subject: string) {
  return await ctx.db
    .query("users")
    .withIndex("by_clerk_user_id", (query) => query.eq("clerkUserId", subject))
    .first() as Doc | null;
}

function latestTaskDto(task: Doc | null) {
  if (!task) return null;
  return {
    agentTaskId: String(task._id),
    label: stringField(task, "label"),
    kind: stringField(task, "kind"),
    source: stringField(task, "source"),
    status: stringField(task, "status"),
    completedAt: numberField(task, "completedAt"),
    canRevert: task.status === "completed",
    affectedRecords: task.affectedRecords,
  };
}

async function preflightRecord(
  ctx: MutationCtx,
  authorId: GenericId<"users">,
  affected: AgentTaskAffectedRecord,
  recovery: AgentTaskRecoveryRecord,
): Promise<RevertPlan> {
  const table = tableFor(affected.resource);
  const id = ctx.db.normalizeId(table, affected.id);
  const current = id ? await ctx.db.get(id) as Doc | null : null;
  if (!current || String(current.authorId ?? "") !== String(authorId)) {
    revertConflict("an affected record is missing");
  }
  if (revisionOf(current) !== affected.resultingRevision) {
    revertConflict("an affected record changed after the task");
  }

  if (recovery.created) {
    assertCreatedRecordSafe(affected.resource, current, recovery.safety);
    return {
      action: "delete",
      affected,
      current,
      safety: recovery.safety,
      ...(affected.resource === "story"
        ? { currentStoryTags: await boundedStoryTags(ctx, id as GenericId<"stories">) }
        : {}),
      ...(affected.resource === "chapter"
        ? { currentBlocks: await boundedChapterBlocks(ctx, id as GenericId<"chapters">) }
        : {}),
    };
  }

  const before = chapterSnapshot(recovery.before, affected.resource);
  assertSnapshot(affected, authorId, before.doc);
  const plan: RestorePlan = {
    action: "restore",
    affected,
    current,
    before: before.doc,
  };
  if (affected.resource === "story") {
    plan.currentStoryTags = await boundedStoryTags(ctx, id as GenericId<"stories">);
    plan.restoredStoryTags = await restorableStoryTags(ctx, authorId, before.doc);
  }
  if (affected.resource === "chapter") {
    await assertRestorableChapterParent(ctx, authorId, before.doc);
    if (before.blocks) {
      plan.beforeBlocks = validateBlockSnapshots(before.blocks, affected.id, before.doc);
      plan.currentBlocks = await boundedChapterBlocks(ctx, id as GenericId<"chapters">);
    }
  }
  return plan;
}

function chapterSnapshot(
  before: Record<string, AgentTaskJson>,
  resource: AgentTaskResource,
) {
  if (resource !== "chapter" || before.doc === undefined || before.blocks === undefined) {
    return { doc: before };
  }
  const doc = plainObject(before.doc, "chapter snapshot");
  if (!Array.isArray(before.blocks)) revertConflict("chapter block recovery is invalid");
  return { doc, blocks: before.blocks };
}

function assertSnapshot(
  affected: AgentTaskAffectedRecord,
  authorId: GenericId<"users">,
  before: Record<string, AgentTaskJson>,
) {
  assertOnlyFields(before, RESOURCE_FIELDS[affected.resource], "record snapshot");
  if (String(before.authorId ?? "") !== String(authorId)) {
    revertConflict("record snapshot ownership changed");
  }
  if (revisionOf(before) !== affected.beforeRevision) {
    revertConflict("record snapshot revision is invalid");
  }
}

function assertCreatedRecordSafe(
  resource: AgentTaskResource,
  current: Doc,
  safety: Record<string, AgentTaskJson>,
) {
  if (resource === "taxonomy") {
    if (safety.unpublished !== true
      || safety.kind !== current.kind
      || safety.slug !== current.slug) {
      revertConflict("created taxonomy no longer matches its safe state");
    }
    return;
  }
  if (safety.status !== "draft" || current.status !== "draft" || safety.slug !== current.slug) {
    revertConflict("created record is no longer an unchanged draft");
  }
  if (resource === "story") {
    if (normalizedId(safety.seriesId) !== normalizedId(current.seriesId)
      || current.publishedAt !== undefined
      || current.latestPublishedAt !== undefined) {
      revertConflict("created story was published or changed");
    }
  }
  if (resource === "chapter") {
    if (safety.storyId !== String(current.storyId ?? "")
      || current.scheduledFor !== undefined
      || current.publishedAt !== undefined) {
      revertConflict("created chapter was published, scheduled, or changed");
    }
  }
}

async function restorableStoryTags(
  ctx: MutationCtx,
  authorId: GenericId<"users">,
  before: Record<string, AgentTaskJson>,
) {
  const seriesId = normalizedId(before.seriesId);
  if (seriesId) await assertOwnedReference(ctx, "series", seriesId, authorId);
  const tagIds = stringArray(before.tagIds);
  const warningTagIds = stringArray(before.warningTagIds);
  if (tagIds.length + warningTagIds.length > MAX_RELATIONSHIPS) {
    revertConflict("story relationship recovery exceeds the supported bound");
  }
  const rows: RestorePlan["restoredStoryTags"] = [];
  for (const tagId of tagIds) {
    const tag = await ownedReference(ctx, "tags", tagId, authorId);
    if (tag.kind !== "genre" && tag.kind !== "trope") {
      revertConflict("story tag recovery has an incompatible taxonomy kind");
    }
    rows.push({
      tagId: tag._id as GenericId<"tags">,
      tagKind: tag.kind,
    });
  }
  for (const tagId of warningTagIds) {
    const tag = await ownedReference(ctx, "tags", tagId, authorId);
    if (tag.kind !== "warning") {
      revertConflict("story warning recovery has an incompatible taxonomy kind");
    }
    rows.push({ tagId: tag._id as GenericId<"tags">, tagKind: "warning" });
  }
  return rows;
}

async function assertRestorableChapterParent(
  ctx: MutationCtx,
  authorId: GenericId<"users">,
  before: Record<string, AgentTaskJson>,
) {
  const storyId = normalizedId(before.storyId);
  if (!storyId) revertConflict("chapter recovery has no parent story");
  await assertOwnedReference(ctx, "stories", storyId, authorId);
}

async function assertOwnedReference(
  ctx: MutationCtx,
  table: "tags" | "series" | "stories",
  rawId: string,
  authorId: GenericId<"users">,
) {
  await ownedReference(ctx, table, rawId, authorId);
}

async function ownedReference(
  ctx: MutationCtx,
  table: "tags" | "series" | "stories",
  rawId: string,
  authorId: GenericId<"users">,
) {
  const id = ctx.db.normalizeId(table, rawId);
  const doc = id ? await ctx.db.get(id) as Doc | null : null;
  if (!doc || String(doc.authorId ?? "") !== String(authorId)) {
    revertConflict("a recovery reference is no longer available");
  }
  return doc;
}

function validateBlockSnapshots(
  blocks: AgentTaskJson[],
  chapterId: string,
  chapter: Record<string, AgentTaskJson>,
) {
  if (blocks.length > MAX_CHAPTER_BLOCKS) {
    revertConflict("chapter block recovery exceeds the supported bound");
  }
  const storyId = String(chapter.storyId ?? "");
  return blocks.map((value) => {
    const block = plainObject(value, "chapter block snapshot");
    assertOnlyFields(block, BLOCK_FIELDS, "chapter block snapshot");
    if (block.chapterId !== chapterId || block.storyId !== storyId) {
      revertConflict("chapter block recovery belongs to another aggregate");
    }
    return block;
  });
}

async function assertNoExternalReferences(
  ctx: MutationCtx,
  plan: DeletePlan,
  plans: Map<string, RevertPlan>,
) {
  const id = plan.affected.id;
  if (plan.affected.resource === "taxonomy") {
    const rows = await ctx.db
      .query("storyTags")
      .withIndex("by_tag", (query) => query.eq("tagId", plan.current._id as GenericId<"tags">))
      .take(MAX_AFFECTED_RECORDS + 1) as Doc[];
    if (rows.length > MAX_AFFECTED_RECORDS) {
      revertConflict("created taxonomy has too many references to prove safe removal");
    }
    for (const row of rows) {
      if (postRevertStoryReferences(plans.get(recordKey("story", String(row.storyId))), id)) {
        revertConflict("created taxonomy is still referenced");
      }
    }
    // storyTags is the indexed relationship source, while story aggregates also
    // retain IDs for direct reads. Check that denormalized side too and refuse
    // removal if the bounded scan cannot prove safety.
    const stories = await ctx.db
      .query("stories")
      .withIndex("by_author", (query) =>
        query.eq("authorId", plan.current.authorId as GenericId<"users">))
      .take(MAX_AUTHOR_STORIES_FOR_REFERENCE_CHECK + 1) as Doc[];
    if (stories.length > MAX_AUTHOR_STORIES_FOR_REFERENCE_CHECK) {
      revertConflict("created taxonomy has too many possible references to prove safe removal");
    }
    for (const story of stories) {
      const currentlyReferences = [
        ...stringArray(story.tagIds as AgentTaskJson | undefined),
        ...stringArray(story.warningTagIds as AgentTaskJson | undefined),
      ].includes(id);
      if (currentlyReferences
        && postRevertStoryReferences(plans.get(recordKey("story", String(story._id))), id)) {
        revertConflict("created taxonomy is still referenced");
      }
    }
    return;
  }
  if (plan.affected.resource === "series") {
    const stories = await ctx.db
      .query("stories")
      .withIndex("by_series", (query) => query.eq("seriesId", plan.current._id as GenericId<"series">))
      .take(MAX_AFFECTED_RECORDS + 1) as Doc[];
    if (stories.length > MAX_AFFECTED_RECORDS) {
      revertConflict("created series has too many references to prove safe removal");
    }
    for (const story of stories) {
      if (postRevertStoryReferencesSeries(
        plans.get(recordKey("story", String(story._id))),
        id,
      )) {
        revertConflict("created series is still referenced");
      }
    }
    await assertNoCommentReference(ctx, "by_series_status_created", "seriesId", plan.current._id);
    return;
  }
  if (plan.affected.resource === "story") {
    const chapters = await ctx.db
      .query("chapters")
      .withIndex("by_story_order", (query) => query.eq("storyId", plan.current._id as GenericId<"stories">))
      .take(MAX_AFFECTED_RECORDS + 1) as Doc[];
    if (chapters.length > MAX_AFFECTED_RECORDS) {
      revertConflict("created story has too many child chapters to prove safe removal");
    }
    for (const chapter of chapters) {
      const chapterPlan = plans.get(recordKey("chapter", String(chapter._id)));
      if (!chapterPlan || chapterPlan.action !== "delete") {
        revertConflict("created story is still referenced by a chapter");
      }
    }
    await assertNoCommentReference(ctx, "by_story_status_created", "storyId", plan.current._id);
    const scheduled = await ctx.db
      .query("scheduledPublishes")
      .withIndex("by_story_status", (query) => query.eq("storyId", plan.current._id as GenericId<"stories">))
      .first();
    if (scheduled) revertConflict("created story is still referenced by a publish schedule");
    return;
  }
  const scheduled = await ctx.db
    .query("scheduledPublishes")
    .withIndex("by_chapter", (query) => query.eq("chapterId", plan.current._id as GenericId<"chapters">))
    .first();
  if (scheduled) revertConflict("created chapter is still referenced by a publish schedule");
  await assertNoCommentReference(ctx, "by_chapter_status_created", "chapterId", plan.current._id);
}

function postRevertStoryReferences(plan: RevertPlan | undefined, taxonomyId: string) {
  if (!plan) return true;
  if (plan.action === "delete") return false;
  return [...stringArray(plan.before.tagIds), ...stringArray(plan.before.warningTagIds)]
    .includes(taxonomyId);
}

function postRevertStoryReferencesSeries(plan: RevertPlan | undefined, seriesId: string) {
  if (!plan) return true;
  if (plan.action === "delete") return false;
  return normalizedId(plan.before.seriesId) === seriesId;
}

async function assertNoCommentReference(
  ctx: MutationCtx,
  index: "by_series_status_created" | "by_story_status_created" | "by_chapter_status_created",
  field: "seriesId" | "storyId" | "chapterId",
  id: GenericId<string>,
) {
  const comment = await ctx.db
    .query("comments")
    .withIndex(index, (query) => query.eq(field, id as never))
    .first();
  if (comment) revertConflict("created record is still referenced by a comment");
}

async function applyRestore(ctx: MutationCtx, plan: RestorePlan, now: number) {
  const patch: Record<string, Value | undefined> = {};
  const fields = new Set([
    ...Object.keys(plan.current).filter((key) => key !== "_id" && key !== "_creationTime"),
    ...Object.keys(plan.before),
  ]);
  for (const field of fields) {
    if (field === "revision" || field === "updatedAt") continue;
    patch[field] = plan.before[field] as Value | undefined;
  }
  patch.revision = plan.affected.resultingRevision + 1;
  patch.updatedAt = now;
  await ctx.db.patch(plan.current._id, patch);

  if (plan.affected.resource === "story") {
    for (const row of plan.currentStoryTags ?? []) await ctx.db.delete(row._id);
    const storyId = plan.current._id as GenericId<"stories">;
    for (const tag of plan.restoredStoryTags ?? []) {
      await ctx.db.insert("storyTags", {
        storyId,
        tagId: tag.tagId,
        tagKind: tag.tagKind,
        createdAt: now,
      });
    }
  }

  if (plan.affected.resource === "chapter" && plan.beforeBlocks) {
    for (const block of plan.currentBlocks ?? []) await ctx.db.delete(block._id);
    for (const block of plan.beforeBlocks) {
      await ctx.db.insert("chapterBlocks", block as Record<string, Value>);
    }
  }
}

async function applyDelete(ctx: MutationCtx, plan: DeletePlan) {
  for (const row of plan.currentStoryTags ?? []) await ctx.db.delete(row._id);
  for (const block of plan.currentBlocks ?? []) await ctx.db.delete(block._id);
  await ctx.db.delete(plan.current._id);
}

async function boundedStoryTags(ctx: MutationCtx, storyId: GenericId<"stories">) {
  const rows = await ctx.db
    .query("storyTags")
    .withIndex("by_story", (query) => query.eq("storyId", storyId))
    .take(MAX_RELATIONSHIPS + 1) as Doc[];
  if (rows.length > MAX_RELATIONSHIPS) {
    revertConflict("story relationship state exceeds the supported bound");
  }
  return rows;
}

async function boundedChapterBlocks(ctx: MutationCtx, chapterId: GenericId<"chapters">) {
  const rows = await ctx.db
    .query("chapterBlocks")
    .withIndex("by_chapter_order", (query) => query.eq("chapterId", chapterId))
    .take(MAX_CHAPTER_BLOCKS + 1) as Doc[];
  if (rows.length > MAX_CHAPTER_BLOCKS) {
    revertConflict("chapter prose state exceeds the supported bound");
  }
  return rows;
}

function parseAffectedRecords(value: unknown): AgentTaskAffectedRecord[] {
  if (!Array.isArray(value) || value.length > MAX_AFFECTED_RECORDS) {
    revertConflict("task affected-record metadata is invalid");
  }
  const seen = new Set<string>();
  return value.map((raw) => {
    const record = raw as Partial<AgentTaskAffectedRecord>;
    if (!isResource(record.resource)
      || typeof record.id !== "string"
      || typeof record.created !== "boolean"
      || !validRevision(record.resultingRevision)
      || (!record.created && !validRevision(record.beforeRevision))) {
      revertConflict("task affected-record metadata is invalid");
    }
    if ((record.created && (record.beforeRevision !== undefined || record.resultingRevision < 1))
      || (!record.created && record.resultingRevision !== record.beforeRevision! + 1)) {
      revertConflict("task affected-record revision metadata is invalid");
    }
    const key = recordKey(record.resource, record.id);
    if (seen.has(key)) revertConflict("task affected-record metadata is duplicated");
    seen.add(key);
    return record as AgentTaskAffectedRecord;
  });
}

function parseRecovery(
  recoveryJson: unknown,
  affected: AgentTaskAffectedRecord[],
) {
  let value: unknown;
  try {
    value = JSON.parse(String(recoveryJson));
  } catch {
    revertConflict("task recovery is invalid");
  }
  const root = value as { records?: unknown };
  if (!root || !Array.isArray(root.records) || root.records.length !== affected.length) {
    revertConflict("task recovery is incomplete");
  }
  const affectedByKey = new Map(
    affected.map((record) => [recordKey(record.resource, record.id), record]),
  );
  const output = new Map<string, AgentTaskRecoveryRecord>();
  for (const raw of root.records) {
    const record = raw as Partial<AgentTaskRecoveryRecord>;
    if (!isResource(record.resource) || typeof record.id !== "string") {
      revertConflict("task recovery is invalid");
    }
    const key = recordKey(record.resource, record.id);
    const matched = affectedByKey.get(key);
    if (!matched || output.has(key) || matched.created !== record.created) {
      revertConflict("task recovery does not match affected records");
    }
    if (record.created) {
      const created = record as Partial<Extract<AgentTaskRecoveryRecord, { created: true }>>;
      created.safety = plainObject(created.safety, "created-record safety");
    } else {
      const restored = record as Partial<Extract<AgentTaskRecoveryRecord, { created: false }>>;
      restored.before = plainObject(restored.before, "record snapshot");
    }
    output.set(key, record as AgentTaskRecoveryRecord);
  }
  return output;
}

function plainObject(value: unknown, name: string): Record<string, AgentTaskJson> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    revertConflict(`${name} is invalid`);
  }
  return value as Record<string, AgentTaskJson>;
}

function assertOnlyFields(
  value: Record<string, AgentTaskJson>,
  fields: ReadonlySet<string>,
  name: string,
) {
  if (Object.keys(value).some((key) => !fields.has(key))) {
    revertConflict(`${name} contains unsupported fields`);
  }
}

function stringArray(value: AgentTaskJson | undefined) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    revertConflict("relationship recovery is invalid");
  }
  return value as string[];
}

function normalizedId(value: unknown) {
  return typeof value === "string" && value ? value : undefined;
}

function tableFor(resource: AgentTaskResource) {
  if (resource === "taxonomy") return "tags" as const;
  if (resource === "series") return "series" as const;
  if (resource === "story") return "stories" as const;
  return "chapters" as const;
}

function recordKey(resource: AgentTaskResource, id: string) {
  return `${resource}:${id}`;
}

function isResource(value: unknown): value is AgentTaskResource {
  return value === "taxonomy" || value === "series" || value === "story" || value === "chapter";
}

function revisionOf(doc: Record<string, unknown>) {
  return typeof doc.revision === "number" && Number.isFinite(doc.revision)
    ? Math.max(0, Math.floor(doc.revision))
    : 0;
}

function validRevision(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function stringField(doc: Record<string, unknown>, field: string) {
  return typeof doc[field] === "string" ? doc[field] as string : "";
}

function numberField(doc: Record<string, unknown>, field: string) {
  return typeof doc[field] === "number" ? doc[field] as number : 0;
}

function revertConflict(reason: string): never {
  throw new Error(`REVERT_CONFLICT: ${reason}.`);
}
