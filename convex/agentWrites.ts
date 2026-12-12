import {
  internalMutationGeneric,
  mutationGeneric,
} from "convex/server";
import type { GenericDataModel, GenericMutationCtx } from "convex/server";
import type { GenericId } from "convex/values";
import { v } from "convex/values";
import {
  parseAgentCommandEnvelope,
  parseAgentContentPackage,
  type AgentContentPackage,
  type AgentResourceType,
  type AgentWriteCommand,
  type ResourceRef,
} from "../src/lib/agent-write";
import { requireAuthorUser } from "./authorAuth";
import { resolveDelegatedActor, resolveMcpOauthActor } from "./agentSessions";
import {
  agentTaskLookupKey,
  runAgentTaskIdempotently,
  type AgentTaskJson,
  type AgentTaskSource,
} from "./agentTasks";
import {
  executeAgentEditorialCommand,
  stableReferenceResolver,
  type AgentReferenceResolver,
} from "./agentWriteDomain";

type MutationCtx = GenericMutationCtx<GenericDataModel>;
type WriteActor = {
  authorId: GenericId<"users">;
  authorSubject?: string;
  source: AgentTaskSource;
  agentSessionId?: GenericId<"agentSessions">;
  agentLabel?: string;
};

export type StoredPackageActor = WriteActor;

export const executeCommandForAuthor = mutationGeneric({
  args: { request: v.any() },
  handler: async (ctx, args) => {
    const { userId, identity } = await requireAuthorUser(ctx);
    return executeCommand(ctx, {
      authorId: userId,
      authorSubject: identity.subject,
      source: "author-cookie",
    }, args.request);
  },
});

export const executeCommandForDelegated = internalMutationGeneric({
  args: { deviceDigest: v.string(), request: v.any() },
  handler: async (ctx, args) => {
    const actor = await resolveDelegatedActor(ctx, args.deviceDigest, ["content:write"]);
    return executeCommand(ctx, {
      authorId: actor.authorId,
      authorSubject: actor.authorSubject,
      source: "delegated",
      agentSessionId: actor.agentSessionId as GenericId<"agentSessions">,
      agentLabel: actor.agentLabel,
    }, args.request);
  },
});

export const executeCommandForMcpOauth = internalMutationGeneric({
  args: { authorSubject: v.string(), request: v.any() },
  handler: async (ctx, args) => {
    const actor = await resolveMcpOauthActor(ctx, args.authorSubject, ["content:write"]);
    return executeCommand(ctx, {
      authorId: actor.authorId,
      authorSubject: actor.authorSubject,
      source: "delegated",
      agentLabel: actor.agentLabel,
    }, args.request);
  },
});

export const executePackageForAuthor = mutationGeneric({
  args: { request: v.any() },
  handler: async (ctx, args) => {
    const { userId, identity } = await requireAuthorUser(ctx);
    return executePackage(ctx, {
      authorId: userId,
      authorSubject: identity.subject,
      source: "author-cookie",
    }, args.request);
  },
});

export const executePackageForDelegated = internalMutationGeneric({
  args: { deviceDigest: v.string(), request: v.any() },
  handler: async (ctx, args) => {
    const actor = await resolveDelegatedActor(ctx, args.deviceDigest, ["content:write"]);
    return executePackage(ctx, {
      authorId: actor.authorId,
      authorSubject: actor.authorSubject,
      source: "delegated",
      agentSessionId: actor.agentSessionId as GenericId<"agentSessions">,
      agentLabel: actor.agentLabel,
    }, args.request);
  },
});

export const executePackageForMcpOauth = internalMutationGeneric({
  args: { authorSubject: v.string(), request: v.any() },
  handler: async (ctx, args) => {
    const actor = await resolveMcpOauthActor(ctx, args.authorSubject, ["content:write"]);
    return executePackage(ctx, {
      authorId: actor.authorId,
      authorSubject: actor.authorSubject,
      source: "delegated",
      agentLabel: actor.agentLabel,
    }, args.request);
  },
});

export const validatePackageForAuthor = mutationGeneric({
  args: { request: v.any() },
  handler: async (ctx, args) => {
    const { userId, identity } = await requireAuthorUser(ctx);
    return validatePackage(ctx, {
      authorId: userId,
      authorSubject: identity.subject,
      source: "author-cookie",
    }, args.request);
  },
});

export const validatePackageForDelegated = internalMutationGeneric({
  args: { deviceDigest: v.string(), request: v.any() },
  handler: async (ctx, args) => {
    const actor = await resolveDelegatedActor(ctx, args.deviceDigest, ["content:write"]);
    return validatePackage(ctx, {
      authorId: actor.authorId,
      authorSubject: actor.authorSubject,
      source: "delegated",
      agentSessionId: actor.agentSessionId as GenericId<"agentSessions">,
      agentLabel: actor.agentLabel,
    }, args.request);
  },
});

export const validatePackageForMcpOauth = internalMutationGeneric({
  args: { authorSubject: v.string(), request: v.any() },
  handler: async (ctx, args) => {
    const actor = await resolveMcpOauthActor(ctx, args.authorSubject, ["content:write"]);
    return validatePackage(ctx, {
      authorId: actor.authorId,
      authorSubject: actor.authorSubject,
      source: "delegated",
      agentLabel: actor.agentLabel,
    }, args.request);
  },
});

async function executeCommand(ctx: MutationCtx, actor: WriteActor, request: unknown) {
  const envelope = parseAgentCommandEnvelope(request);
  await assertNoStagedIdempotency(
    ctx,
    actor.authorId,
    actor.authorSubject,
    envelope.idempotencyKey,
  );
  return runAgentTaskIdempotently(ctx, {
    ...actor,
    kind: "command",
    label: envelope.label,
    idempotencyKey: envelope.idempotencyKey,
    request: envelope as unknown as AgentTaskJson,
  }, async () => {
    const completion = await executeAgentEditorialCommand(ctx, actor, envelope.command);
    return {
      result: completion.result,
      affectedRecords: completion.affectedRecords,
      recovery: { records: completion.recoveryRecords },
    };
  });
}

async function executePackage(ctx: MutationCtx, actor: WriteActor, request: unknown) {
  const contentPackage = parseAgentContentPackage(request);
  if (contentPackage.mode !== "execute") {
    throw new Error("INVALID_MODE: execute endpoint requires mode execute.");
  }
  await assertNoStagedIdempotency(
    ctx,
    actor.authorId,
    actor.authorSubject,
    contentPackage.idempotencyKey,
  );
  return runAgentTaskIdempotently(ctx, {
    ...actor,
    kind: "package",
    label: contentPackage.label,
    idempotencyKey: contentPackage.idempotencyKey,
    request: contentPackage as unknown as AgentTaskJson,
  }, async () => {
    return runPackageOperations(ctx, actor, contentPackage, "execute");
  });
}

/** Called only by the authenticated legacy change-set apply mutation. */
export async function executeStoredAgentPackage(
  ctx: MutationCtx,
  actor: StoredPackageActor,
  contentPackage: AgentContentPackage,
  changeSetId: GenericId<"contentChangeSets">,
) {
  if (contentPackage.mode !== "stage") {
    throw new Error("INVALID_MODE: stored change set must contain a stage package.");
  }
  return runAgentTaskIdempotently(ctx, {
    ...actor,
    kind: "package",
    label: contentPackage.label,
    idempotencyKey: contentPackage.idempotencyKey,
    request: {
      ...contentPackage as unknown as Record<string, AgentTaskJson>,
      stagedChangeSetId: String(changeSetId),
    },
  }, async () => runPackageOperations(ctx, actor, contentPackage, "stage"));
}

export async function validateParsedAgentPackage(
  ctx: MutationCtx,
  actor: StoredPackageActor,
  contentPackage: AgentContentPackage,
) {
  await preflightPackage(ctx, actor, contentPackage);
  return {
    valid: true,
    mode: contentPackage.mode,
    operationCount: contentPackage.operations.length,
    operationIds: contentPackage.operations.map((operation) => operation.operationId),
  };
}

async function validatePackage(
  ctx: MutationCtx,
  actor: WriteActor,
  request: unknown,
) {
  const contentPackage = parseAgentContentPackage(request);
  return validateParsedAgentPackage(ctx, actor, contentPackage);
}

async function runPackageOperations(
  ctx: MutationCtx,
  actor: WriteActor,
  contentPackage: AgentContentPackage,
  sourceMode: "execute" | "stage",
) {
  await preflightPackage(ctx, actor, contentPackage);
  const refs = new Map<string, { resource: AgentResourceType; id: GenericId<string> }>();
  const resolve = packageResolver(ctx, refs);
  const affectedRecords = [];
  const recoveryRecords = [];
  const operations: AgentTaskJson[] = [];
  for (const operation of contentPackage.operations) {
    const completion = await executeAgentEditorialCommand(ctx, actor, operation.command, resolve);
    if (operation.clientRef) {
      if (!completion.produced) {
        throw new Error("INVALID_REFERENCE: operation did not produce its declared client reference.");
      }
      refs.set(operation.clientRef, completion.produced);
    }
    affectedRecords.push(...completion.affectedRecords);
    recoveryRecords.push(...completion.recoveryRecords);
    operations.push({ operationId: operation.operationId, result: completion.result });
  }
  return {
    result: {
      mode: "execute",
      sourceMode,
      operations,
      clientRefs: Object.fromEntries(
        [...refs.entries()].map(([key, value]) => [key, {
          resource: value.resource,
          id: String(value.id),
        }]),
      ),
    },
    affectedRecords,
    recovery: { records: recoveryRecords },
  };
}

/**
 * Resolves every existing target/relation and projected create key before the
 * executor's first write. Domain handlers repeat the same checks when writing.
 */
async function preflightPackage(
  ctx: MutationCtx,
  actor: WriteActor,
  contentPackage: AgentContentPackage,
) {
  const plannedRefs = new Map<string, {
    resource: AgentResourceType;
    taxonomyKind?: "genre" | "trope" | "warning";
  }>();
  const projectedKeys = new Set<string>();
  for (const operation of contentPackage.operations) {
    if (operation.clientRef) {
      plannedRefs.set(operation.clientRef, {
        resource: producedResource(operation.command),
        ...(operation.command.type === "taxonomy.ensure" || operation.command.type === "taxonomy.create"
          ? { taxonomyKind: operation.command.input.kind }
          : {}),
      });
    }
    const projectedKey = projectedInputKey(operation.command);
    if (projectedKey) {
      if (projectedKeys.has(projectedKey)) {
        throw new Error("SLUG_CONFLICT: package projects the same routing key more than once.");
      }
      projectedKeys.add(projectedKey);
    }
  }
  for (const operation of contentPackage.operations) {
    await preflightCommand(ctx, actor, operation.command, plannedRefs, projectedKeys);
  }
}

async function preflightCommand(
  ctx: MutationCtx,
  actor: WriteActor,
  command: AgentWriteCommand,
  plannedRefs: Map<string, {
    resource: AgentResourceType;
    taxonomyKind?: "genre" | "trope" | "warning";
  }>,
  projectedKeys: Set<string>,
) {
  const check = async (resource: AgentResourceType, ref: ResourceRef) => {
    if ("clientRef" in ref) {
      if (plannedRefs.get(ref.clientRef)?.resource !== resource) {
        throw new Error("INCOMPATIBLE_REFERENCE: package reference type changed.");
      }
      return null;
    }
    const table = tableFor(resource);
    const id = ctx.db.normalizeId(table, ref.id);
    const doc = id ? await ctx.db.get(id) as Record<string, unknown> | null : null;
    if (!doc || String(doc.authorId ?? "") !== String(actor.authorId)) {
      throw new Error("RESOURCE_NOT_FOUND: stable record was not found.");
    }
    return doc;
  };
  const checkTaxonomy = async (ref: ResourceRef, expected: "tag" | "warning") => {
    if ("clientRef" in ref) {
      const kind = plannedRefs.get(ref.clientRef)?.taxonomyKind;
      if (!kind || (expected === "warning" ? kind !== "warning" : kind === "warning")) {
        throw new Error("TAXONOMY_KIND_MISMATCH: taxonomy relationship kind is invalid.");
      }
      return;
    }
    const doc = await check("taxonomy", ref);
    const kind = String(doc?.kind ?? "");
    if (expected === "warning" ? kind !== "warning" : kind === "warning") {
      throw new Error("TAXONOMY_KIND_MISMATCH: taxonomy relationship kind is invalid.");
    }
  };
  if (command.type === "taxonomy.ensure" || command.type === "taxonomy.create") {
    const existing = await ctx.db
      .query("tags")
      .withIndex("by_slug", (query) => query.eq("slug", command.input.slug))
      .first() as Record<string, unknown> | null;
    if (existing && String(existing.authorId ?? "") !== String(actor.authorId)) {
      throw new Error("RESOURCE_NOT_FOUND: stable record was not found.");
    }
    if (existing && (
      command.type === "taxonomy.create"
      || String(existing.kind ?? "") !== command.input.kind
    )) {
      throw new Error(
        command.type === "taxonomy.ensure"
          ? "TAXONOMY_KIND_CONFLICT: taxonomy slug belongs to another kind."
          : "SLUG_CONFLICT: taxonomy slug already exists.",
      );
    }
  } else if (command.type === "series.create" || command.type === "story.create") {
    const table = command.type === "series.create" ? "series" : "stories";
    const existing = await ctx.db
      .query(table)
      .withIndex("by_slug", (query) => query.eq("slug", command.input.slug))
      .first();
    if (existing) throw new Error("SLUG_CONFLICT: slug already exists.");
  }
  if (command.type === "taxonomy.update") {
    const doc = await check("taxonomy", command.input.target);
    assertExpectedRevision(doc, command.input.expectedRevision!);
    if (command.input.slug && command.input.slug !== String(doc?.slug ?? "")) {
      const conflict = await ctx.db
        .query("tags")
        .withIndex("by_slug", (query) => query.eq("slug", command.input.slug!))
        .first();
      if (conflict) throw new Error("SLUG_CONFLICT: taxonomy slug already exists.");
    }
  } else if (command.type === "series.update") {
    const doc = await check("series", command.input.target);
    assertExpectedRevision(doc, command.input.expectedRevision!);
    await preflightChangedSlug(ctx, "series", command.input.slug, command.input.target.id);
  } else if (command.type === "story.update") {
    const doc = await check("story", command.input.target);
    assertExpectedRevision(doc, command.input.expectedRevision!);
    await preflightChangedSlug(ctx, "stories", command.input.slug, command.input.target.id);
  } else if (command.type === "story.setRelationships") {
    const doc = await check("story", command.input.story);
    assertExpectedRevision(doc, command.input.expectedRevision!);
    const storyId = ctx.db.normalizeId("stories", command.input.story.id)!;
    const existingRelationships = await ctx.db
      .query("storyTags")
      .withIndex("by_story", (query) => query.eq("storyId", storyId))
      .take(101);
    if (existingRelationships.length > 100) {
      throw new Error("RELATIONSHIP_LIMIT_EXCEEDED: story has too many existing taxonomy links.");
    }
    if (command.input.series) await check("series", command.input.series);
    for (const ref of command.input.tags) await checkTaxonomy(ref, "tag");
    for (const ref of command.input.warnings) await checkTaxonomy(ref, "warning");
  } else if (command.type === "story.create") {
    if (command.input.series) await check("series", command.input.series);
    for (const ref of command.input.tags ?? []) await checkTaxonomy(ref, "tag");
    for (const ref of command.input.warnings ?? []) await checkTaxonomy(ref, "warning");
  } else if (command.type === "chapter.createDraft") {
    const story = await check("story", command.input.story);
    if (story && "id" in command.input.story) {
      const storyId = ctx.db.normalizeId("stories", command.input.story.id)!;
      const chapters = await ctx.db
        .query("chapters")
        .withIndex("by_story_slug", (query) => query.eq("storyId", storyId))
        .take(101);
      if (chapters.length > 100) {
        throw new Error("CHAPTER_LIMIT_EXCEEDED: story has too many chapters.");
      }
      if (chapters.some((chapter) => chapter.slug === command.input.slug)) {
        throw new Error("SLUG_CONFLICT: chapter slug already exists in this story.");
      }
    }
  } else if (command.type === "chapter.updateContent") {
    const doc = await check("chapter", command.input.target);
    assertExpectedRevision(doc, command.input.expectedRevision!);
    const parentStoryId = String(doc?.storyId ?? "");
    await check("story", { id: parentStoryId });
    const chapterId = ctx.db.normalizeId("chapters", command.input.target.id)!;
    const existingBlocks = await ctx.db
      .query("chapterBlocks")
      .withIndex("by_chapter_order", (query) => query.eq("chapterId", chapterId))
      .take(1_001);
    if (existingBlocks.length > 1_000) {
      throw new Error("CHAPTER_PROSE_LIMIT_EXCEEDED: chapter has too many prose blocks.");
    }
    if (command.input.slug && command.input.slug !== String(doc?.slug ?? "")) {
      const storyId = ctx.db.normalizeId("stories", String(doc?.storyId ?? ""));
      if (!storyId) throw new Error("STORY_NOT_FOUND: chapter parent was not found.");
      const projectedKey = `chapter:id:${String(storyId)}:${command.input.slug}`;
      if (projectedKeys.has(projectedKey)) {
        throw new Error("SLUG_CONFLICT: package projects the same chapter slug more than once.");
      }
      projectedKeys.add(projectedKey);
      const chapters = await ctx.db
        .query("chapters")
        .withIndex("by_story_slug", (query) => query.eq("storyId", storyId))
        .take(101);
      if (chapters.length > 100) {
        throw new Error("CHAPTER_LIMIT_EXCEEDED: story has too many chapters.");
      }
      if (chapters.some((chapter) =>
        chapter.slug === command.input.slug
        && String(chapter._id) !== command.input.target.id
      )) {
        throw new Error("SLUG_CONFLICT: chapter slug already exists in this story.");
      }
    }
  } else if (command.type === "chapter.reorder") {
    await check("story", command.input.story);
    const storyId = ctx.db.normalizeId("stories", command.input.story.id)!;
    const current = await ctx.db
      .query("chapters")
      .withIndex("by_story_order", (query) => query.eq("storyId", storyId))
      .take(101);
    if (current.length > 100) {
      throw new Error("CHAPTER_LIMIT_EXCEEDED: story has too many chapters.");
    }
    if (current.length !== command.input.chapters.length) {
      throw new Error("ORDER_MISMATCH: every chapter must be included.");
    }
    const currentIds = new Set(current.map((chapter) => String(chapter._id)));
    for (const entry of command.input.chapters) {
      const doc = await check("chapter", entry.chapter);
      assertExpectedRevision(doc, entry.expectedRevision!);
      if (!currentIds.has(entry.chapter.id) || String(doc?.storyId ?? "") !== String(storyId)) {
        throw new Error("ORDER_MISMATCH: ordered chapter does not belong to the story.");
      }
    }
  }
}

function packageResolver(
  ctx: MutationCtx,
  refs: Map<string, { resource: AgentResourceType; id: GenericId<string> }>,
): AgentReferenceResolver {
  const stable = stableReferenceResolver(ctx);
  return (resource, reference) => {
    if ("id" in reference) return stable(resource, reference);
    const resolved = refs.get(reference.clientRef);
    if (!resolved) throw new Error("INVALID_REFERENCE: client reference is not available yet.");
    if (resolved.resource !== resource) {
      throw new Error("INCOMPATIBLE_REFERENCE: client reference has the wrong resource type.");
    }
    return resolved.id;
  };
}

function producedResource(command: AgentWriteCommand) {
  if (command.type === "taxonomy.ensure" || command.type === "taxonomy.create") return "taxonomy";
  if (command.type === "series.create") return "series";
  if (command.type === "story.create") return "story";
  if (command.type === "chapter.createDraft") return "chapter";
  throw new Error("INVALID_REFERENCE: command cannot produce a client reference.");
}

function projectedInputKey(command: AgentWriteCommand) {
  if (command.type === "taxonomy.ensure" || command.type === "taxonomy.create") {
    return `taxonomy:${command.input.slug}`;
  }
  if (command.type === "series.create") return `series:${command.input.slug}`;
  if (command.type === "story.create") return `story:${command.input.slug}`;
  if (command.type === "taxonomy.update" && command.input.slug) {
    return `taxonomy:${command.input.slug}`;
  }
  if (command.type === "series.update" && command.input.slug) {
    return `series:${command.input.slug}`;
  }
  if (command.type === "story.update" && command.input.slug) {
    return `story:${command.input.slug}`;
  }
  if (command.type === "chapter.createDraft") {
    const story = "id" in command.input.story
      ? `id:${command.input.story.id}`
      : `ref:${command.input.story.clientRef}`;
    return `chapter:${story}:${command.input.slug}`;
  }
  return null;
}

async function preflightChangedSlug(
  ctx: MutationCtx,
  table: "series" | "stories",
  slug: string | undefined,
  ownId: string,
) {
  if (!slug) return;
  const conflict = await ctx.db
    .query(table)
    .withIndex("by_slug", (query) => query.eq("slug", slug))
    .first();
  if (conflict && String(conflict._id) !== ownId) {
    throw new Error("SLUG_CONFLICT: slug already exists.");
  }
}

function assertExpectedRevision(doc: Record<string, unknown> | null, expected: number) {
  const revision = typeof doc?.revision === "number" ? Math.max(0, Math.floor(doc.revision)) : 0;
  if (revision !== expected) {
    throw new Error("REVISION_CONFLICT: record revision changed; refetch and retry.");
  }
}

function tableFor(resource: AgentResourceType) {
  if (resource === "taxonomy") return "tags";
  if (resource === "story") return "stories";
  if (resource === "chapter") return "chapters";
  return "series";
}

async function assertNoStagedIdempotency(
  ctx: MutationCtx,
  authorId: GenericId<"users">,
  authorSubject: string | undefined,
  idempotencyKey: string,
) {
  const lookupKey = agentTaskLookupKey(authorId, idempotencyKey);
  const staged = await ctx.db
    .query("contentChangeSets")
    .withIndex("by_lookup_key", (query) => query.eq("lookupKey", lookupKey))
    .unique();
  if (staged) {
    throw new Error("IDEMPOTENCY_CONFLICT: idempotency key is reserved by a staged package.");
  }
  if (authorSubject) {
    const legacyLookupKey = `${authorSubject.length}:${authorSubject}${idempotencyKey}`;
    const legacy = await ctx.db
      .query("contentChangeSets")
      .withIndex("by_lookup_key", (query) => query.eq("lookupKey", legacyLookupKey))
      .unique();
    if (legacy) {
      throw new Error("IDEMPOTENCY_CONFLICT: idempotency key is reserved by a legacy change set.");
    }
  }
}
