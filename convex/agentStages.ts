import { internalMutationGeneric, mutationGeneric } from "convex/server";
import type { GenericDataModel, GenericMutationCtx } from "convex/server";
import type { GenericId } from "convex/values";
import { v } from "convex/values";
import {
  parseAgentContentPackage,
  type AgentContentPackage,
} from "../src/lib/agent-write";
import { requireAuthorUser } from "./authorAuth";
import { resolveDelegatedActor, resolveMcpOauthActor } from "./agentSessions";
import {
  agentTaskLookupKey,
  canonicalAgentTaskChecksum,
  type AgentTaskJson,
  type AgentTaskSource,
} from "./agentTasks";
import { validateParsedAgentPackage } from "./agentWrites";

type MutationCtx = GenericMutationCtx<GenericDataModel>;
type StageActor = {
  authorId: GenericId<"users">;
  authorSubject: string;
  source: AgentTaskSource;
  agentSessionId?: GenericId<"agentSessions">;
};

export const stagePackageForAuthor = mutationGeneric({
  args: { request: v.any() },
  handler: async (ctx, args) => {
    const author = await requireAuthorUser(ctx);
    return stagePackage(ctx, {
      authorId: author.userId,
      authorSubject: author.identity.subject,
      source: "author-cookie",
    }, args.request);
  },
});

export const stagePackageForDelegated = internalMutationGeneric({
  args: { deviceDigest: v.string(), request: v.any() },
  handler: async (ctx, args) => {
    const author = await resolveDelegatedActor(ctx, args.deviceDigest, ["content:write"]);
    return stagePackage(ctx, {
      authorId: author.authorId,
      authorSubject: author.authorSubject,
      source: "delegated",
      agentSessionId: author.agentSessionId as GenericId<"agentSessions">,
    }, args.request);
  },
});

export const stagePackageForMcpOauth = internalMutationGeneric({
  args: { authorSubject: v.string(), request: v.any() },
  handler: async (ctx, args) => {
    const author = await resolveMcpOauthActor(ctx, args.authorSubject, ["content:write"]);
    return stagePackage(ctx, {
      authorId: author.authorId,
      authorSubject: author.authorSubject,
      source: "delegated",
    }, args.request);
  },
});

async function stagePackage(ctx: MutationCtx, actor: StageActor, request: unknown) {
  const contentPackage = parseAgentContentPackage(request);
  if (contentPackage.mode !== "stage") {
    throw new Error("INVALID_MODE: stage endpoint requires mode stage.");
  }
  const checksum = canonicalAgentTaskChecksum(contentPackage as unknown as AgentTaskJson);
  const lookupKey = agentTaskLookupKey(actor.authorId, contentPackage.idempotencyKey);
  const completedTask = await ctx.db
    .query("agentTasks")
    .withIndex("by_lookup_key", (query) => query.eq("lookupKey", lookupKey))
    .unique();
  if (completedTask) {
    throw new Error("IDEMPOTENCY_CONFLICT: idempotency key was already executed.");
  }
  const existing = await ctx.db
    .query("contentChangeSets")
    .withIndex("by_lookup_key", (query) => query.eq("lookupKey", lookupKey))
    .unique();
  if (existing) {
    if (existing.checksum !== checksum || existing.contractKind !== "agent-package") {
      throw new Error("IDEMPOTENCY_CONFLICT: idempotency key was already used for another request.");
    }
    return stageDto(
      existing as Record<string, unknown> & { _id: GenericId<"contentChangeSets"> },
      true,
    );
  }
  const legacyLookupKey = `${actor.authorSubject.length}:${actor.authorSubject}${contentPackage.idempotencyKey}`;
  const legacy = await ctx.db
    .query("contentChangeSets")
    .withIndex("by_lookup_key", (query) => query.eq("lookupKey", legacyLookupKey))
    .unique();
  if (legacy) {
    throw new Error("IDEMPOTENCY_CONFLICT: idempotency key was already used for another request.");
  }

  const validation = await validateParsedAgentPackage(ctx, actor, contentPackage);
  const packageJson = JSON.stringify(contentPackage);
  const now = Date.now();
  const changeSetId = await ctx.db.insert("contentChangeSets", {
    authorSubject: actor.authorSubject,
    contractKind: "agent-package",
    authorId: actor.authorId,
    createdBySource: actor.source,
    ...(actor.agentSessionId ? { createdByAgentSessionId: actor.agentSessionId } : {}),
    lookupKey,
    idempotencyKey: contentPackage.idempotencyKey,
    checksum,
    label: contentPackage.label,
    schemaVersion: contentPackage.schemaVersion,
    status: "validated",
    createdAt: now,
    validatedAt: now,
    validation,
    packageJson,
  });
  return stageDto((await ctx.db.get(changeSetId)) as Record<string, unknown> & {
    _id: GenericId<"contentChangeSets">;
  }, false);
}

function stageDto(
  row: Record<string, unknown> & { _id: GenericId<"contentChangeSets"> },
  replayed: boolean,
) {
  const contentPackage = JSON.parse(String(row.packageJson)) as AgentContentPackage;
  return {
    changeSetId: String(row._id),
    status: String(row.status),
    mode: "stage" as const,
    label: String(row.label),
    operationCount: contentPackage.operations.length,
    createdAt: Number(row.createdAt),
    validatedAt: Number(row.validatedAt),
    replayed,
  };
}
