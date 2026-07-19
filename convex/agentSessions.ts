import {
  internalMutationGeneric,
  mutationGeneric,
  queryGeneric,
} from "convex/server";
import type {
  GenericDataModel,
  GenericMutationCtx,
  GenericQueryCtx,
} from "convex/server";
import { v, type GenericId } from "convex/values";
import {
  AGENT_SESSION_LIMITS,
  activeSessionStatus,
  digestAgentValue,
  normalizeHumanCode,
  parseApprovalScopes,
  parseDeviceRequest,
  type AgentScope,
} from "../src/lib/agent-session";
import {
  isAllowedAuthor,
  requireAuthorIdentity,
  requireAuthorUser,
} from "./authorAuth";

type QueryCtx = GenericQueryCtx<GenericDataModel>;
type MutationCtx = GenericMutationCtx<GenericDataModel>;
type Doc = Record<string, unknown> & {
  _id: GenericId<string>;
  _creationTime: number;
};

const agentScope = v.union(
  v.literal("content:read"),
  v.literal("content:write"),
  v.literal("publish"),
);
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const PENDING_KEY = "pending";
const GLOBAL_POLL_KEY = "poll:global";
const GLOBAL_CREATE_KEY = "create:global";
const FALLBACK_CREATE_SOURCE_KEY = "create:source:fallback";
const ACTIVE_SESSION_KEY = "active";

export const createDeviceRequestInternal = internalMutationGeneric({
  args: {
    deviceDigest: v.string(),
    humanCodeDigest: v.string(),
    agentLabel: v.string(),
    requestedScopes: v.array(agentScope),
    requestedSessionSeconds: v.number(),
  },
  handler: async (ctx, args) => {
    assertDigest(args.deviceDigest);
    assertDigest(args.humanCodeDigest);
    if (args.deviceDigest === args.humanCodeDigest) {
      throw new Error("INVALID_DEVICE_REQUEST: device and human-code digests must differ.");
    }
    const canonical = parseDeviceRequest({
      agentLabel: args.agentLabel,
      scopes: args.requestedScopes,
      expiresInSeconds: args.requestedSessionSeconds,
    });
    const now = Date.now();
    const metadata = await ctx.meta.getRequestMetadata();
    const pepper = process.env.AGENT_SESSION_DIGEST_PEPPER;
    const sourceDigest = metadata.ip
      ? digestAgentValue("source", metadata.ip, pepper)
      : "fallback";
    const sourceKey = await boundedSourceRateKey(ctx, sourceDigest, now);
    const sourceRateError = await consumeRateLimit(
      ctx,
      sourceKey,
      AGENT_SESSION_LIMITS.maxRequestsPerSourceMinute,
      60_000,
      60_000,
      now,
    );
    if (sourceRateError) return failure(sourceRateError);
    const globalRateError = await consumeRateLimit(
      ctx,
      GLOBAL_CREATE_KEY,
      AGENT_SESSION_LIMITS.maxRequestsPerMinute,
      60_000,
      60_000,
      now,
    );
    if (globalRateError) return failure(globalRateError);
    await expirePendingRequestsAndEnforceCap(ctx, now);

    if (await byDigest(ctx, "agentDeviceRequests", "by_device_digest", args.deviceDigest)) {
      throw new Error("DEVICE_SECRET_COLLISION: retry device authorization.");
    }
    if (await byDigest(ctx, "agentDeviceRequests", "by_human_code_digest", args.humanCodeDigest)) {
      throw new Error("HUMAN_CODE_COLLISION: retry device authorization.");
    }

    const id = await ctx.db.insert("agentDeviceRequests", {
      deviceDigest: args.deviceDigest,
      humanCodeDigest: args.humanCodeDigest,
      agentLabel: canonical.agentLabel,
      requestedScopes: canonical.scopes,
      requestedSessionSeconds: canonical.sessionSeconds,
      status: "pending",
      pendingKey: PENDING_KEY,
      pollCount: 0,
      createdAt: now,
      expiresAt: now + AGENT_SESSION_LIMITS.requestTtlMs,
      updatedAt: now,
    });
    return {
      requestId: String(id),
      expiresAt: now + AGENT_SESSION_LIMITS.requestTtlMs,
      intervalMs: AGENT_SESSION_LIMITS.pollIntervalMs,
    };
  },
});

export const pollDeviceRequestInternal = internalMutationGeneric({
  args: { deviceDigest: v.string() },
  handler: async (ctx, args) => {
    assertDigest(args.deviceDigest);
    const now = Date.now();
    const globalLimitError = await recordGlobalPollAttempt(ctx, now);
    if (globalLimitError) return failure(globalLimitError);
    const request = await byDigest(
      ctx,
      "agentDeviceRequests",
      "by_device_digest",
      args.deviceDigest,
    );
    if (!request) return failure("INVALID_DEVICE_SECRET");

    const status = stringField(request, "status");
    if (status === "pending") {
      if (numberField(request, "expiresAt") <= now) {
        return failure("DEVICE_REQUEST_EXPIRED");
      }
      const lastPolledAt = optionalNumber(request, "lastPolledAt");
      if (lastPolledAt && lastPolledAt + AGENT_SESSION_LIMITS.pollIntervalMs > now) {
        return failure("SLOW_DOWN");
      }
      const pollCount = numberField(request, "pollCount");
      if (pollCount >= AGENT_SESSION_LIMITS.maxPolls) {
        return failure("POLL_LIMIT_EXCEEDED");
      }
      await ctx.db.patch(request._id, {
        pollCount: pollCount + 1,
        lastPolledAt: now,
        updatedAt: now,
      });
      return {
        status: "pending" as const,
        expiresAt: numberField(request, "expiresAt"),
        intervalMs: AGENT_SESSION_LIMITS.pollIntervalMs,
      };
    }

    if (status === "denied") {
      return failure("DEVICE_REQUEST_DENIED");
    }
    if (status === "expired") {
      return failure("DEVICE_REQUEST_EXPIRED");
    }
    const sessionId = idField(request, "sessionId") as GenericId<"agentSessions"> | undefined;
    if (!sessionId) return failure("AGENT_SESSION_NOT_FOUND");
    let actor: Awaited<ReturnType<typeof resolveDelegatedActor>>;
    try {
      actor = await resolveDelegatedActor(ctx, args.deviceDigest, []);
    } catch (error) {
      return failure(errorCode(error));
    }
    if (actor.agentSessionId !== String(sessionId)) {
      return failure("AGENT_SESSION_NOT_FOUND");
    }
    return {
      status: "approved" as const,
      sessionId: String(sessionId),
      agentLabel: actor.agentLabel,
      scopes: actor.scopes,
      expiresAt: actor.expiresAt,
    };
  },
});

export const inspectPendingByHumanCode = mutationGeneric({
  args: { humanCode: v.string() },
  handler: async (ctx, args) => {
    const identity = await requireAuthorIdentity(ctx);
    const now = Date.now();
    const lookup = await lookupHumanCode(ctx, identity.subject, args.humanCode, now);
    if (!lookup.ok) return lookup;
    const request = lookup.request;
    if (stringField(request, "status") !== "pending") {
      return failure("DEVICE_REQUEST_ALREADY_RESOLVED");
    }
    if (numberField(request, "expiresAt") <= now) {
      await ctx.db.patch(request._id, {
        status: "expired",
        pendingKey: undefined,
        resolvedAt: now,
        updatedAt: now,
      });
      return failure("DEVICE_REQUEST_EXPIRED");
    }
    const reviewExpiresAt = Math.min(
      numberField(request, "expiresAt"),
      now + AGENT_SESSION_LIMITS.reviewWindowMs,
    );
    await ctx.db.patch(request._id, {
      humanCodeDigest: undefined,
      boundAuthorSubject: identity.subject,
      reviewExpiresAt,
      updatedAt: now,
    });
    return {
      ok: true as const,
      request: { ...requestDto(request), requestId: String(request._id), reviewExpiresAt },
    };
  },
});

export const approveDeviceRequest = mutationGeneric({
  args: { requestId: v.id("agentDeviceRequests"), scopes: v.array(agentScope) },
  handler: async (ctx, args) => {
    const identity = await requireAuthorIdentity(ctx);
    const now = Date.now();
    const request = await ctx.db.get(args.requestId) as Doc | null;
    if (!request || stringField(request, "boundAuthorSubject") !== identity.subject) {
      return failure("DEVICE_REQUEST_NOT_FOUND");
    }
    const status = stringField(request, "status");
    if (status === "approved") {
      const sessionId = idField(request, "sessionId") as GenericId<"agentSessions"> | undefined;
      const session = sessionId ? await ctx.db.get(sessionId) as Doc | null : null;
      return session ? { ok: true as const, session: sessionDto(session, now) } : failure("AGENT_SESSION_NOT_FOUND");
    }
    if (status === "denied") return failure("DEVICE_REQUEST_ALREADY_DENIED");
    if (
      status === "expired"
      || numberField(request, "expiresAt") <= now
      || (optionalNumber(request, "reviewExpiresAt") ?? 0) <= now
    ) {
      if (status !== "expired") {
        await ctx.db.patch(request._id, {
          status: "expired",
          pendingKey: undefined,
          resolvedAt: now,
          updatedAt: now,
        });
      }
      return failure("DEVICE_REVIEW_EXPIRED");
    }

    let scopes: AgentScope[];
    try {
      scopes = parseApprovalScopes(args.scopes, stringArray(request, "requestedScopes"));
    } catch (error) {
      return failure(errorCode(error));
    }
    const author = await requireAuthorUser(ctx);
    await expireSessionsAndEnforceGlobalCap(ctx, now);
    const expiresAt = now + Math.min(
      numberField(request, "requestedSessionSeconds"),
      AGENT_SESSION_LIMITS.maxSessionSeconds,
    ) * 1_000;
    const sessionId = await ctx.db.insert("agentSessions", {
      authorSubject: identity.subject,
      authorId: author.userId,
      ...(author.authorEmail ? { authorEmail: author.authorEmail } : {}),
      deviceDigest: stringField(request, "deviceDigest"),
      agentLabel: stringField(request, "agentLabel"),
      scopes,
      status: "active",
      activeKey: ACTIVE_SESSION_KEY,
      approvedAt: now,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch(request._id, {
      status: "approved",
      pendingKey: undefined,
      authorSubject: identity.subject,
      sessionId,
      resolvedAt: now,
      updatedAt: now,
    });
    const session = await ctx.db.get(sessionId) as Doc | null;
    if (!session) throw new Error("AGENT_SESSION_NOT_FOUND: approved session is missing.");
    return { ok: true as const, session: sessionDto(session, now) };
  },
});

export const denyDeviceRequest = mutationGeneric({
  args: { requestId: v.id("agentDeviceRequests") },
  handler: async (ctx, args) => {
    const identity = await requireAuthorIdentity(ctx);
    const now = Date.now();
    const request = await ctx.db.get(args.requestId) as Doc | null;
    if (!request || stringField(request, "boundAuthorSubject") !== identity.subject) {
      return failure("DEVICE_REQUEST_NOT_FOUND");
    }
    const status = stringField(request, "status");
    if (status === "denied") return { ok: true as const, status: "denied" as const };
    if (status === "approved") return failure("DEVICE_REQUEST_ALREADY_APPROVED");
    if (
      status === "expired"
      || numberField(request, "expiresAt") <= now
      || (optionalNumber(request, "reviewExpiresAt") ?? 0) <= now
    ) {
      if (status !== "expired") {
        await ctx.db.patch(request._id, {
          status: "expired",
          pendingKey: undefined,
          resolvedAt: now,
          updatedAt: now,
        });
      }
      return failure("DEVICE_REVIEW_EXPIRED");
    }
    await ctx.db.patch(request._id, {
      status: "denied",
      pendingKey: undefined,
      authorSubject: identity.subject,
      resolvedAt: now,
      updatedAt: now,
    });
    return { ok: true as const, status: "denied" as const };
  },
});

export const listSessions = queryGeneric({
  handler: async (ctx) => {
    await requireAuthorIdentity(ctx);
    const sessions = await ctx.db
      .query("agentSessions")
      .withIndex("by_created")
      .order("desc")
      .take(AGENT_SESSION_LIMITS.listLimit);
    const now = Date.now();
    return { sessions: (sessions as Doc[]).map((session) => sessionDto(session, now)) };
  },
});

export const revokeSession = mutationGeneric({
  args: { sessionId: v.id("agentSessions") },
  handler: async (ctx, args) => {
    const identity = await requireAuthorIdentity(ctx);
    const now = Date.now();
    const session = await ctx.db.get(args.sessionId) as Doc | null;
    if (!session) {
      return failure("AGENT_SESSION_NOT_FOUND");
    }
    const status = activeSessionStatus(
      stringField(session, "status"),
      numberField(session, "expiresAt"),
      now,
    );
    if (status === "revoked") return { ok: true as const, session: sessionDto(session, now) };
    if (status === "expired") {
      if (stringField(session, "status") !== "expired") {
        await ctx.db.patch(session._id, { status: "expired", activeKey: undefined, updatedAt: now });
      }
      return { ok: true as const, session: { ...sessionDto(session, now), status: "expired" as const } };
    }
    await ctx.db.patch(session._id, {
      status: "revoked",
      activeKey: undefined,
      revokedAt: now,
      revokedBySubject: identity.subject,
      updatedAt: now,
    });
    return {
      ok: true as const,
      session: { ...sessionDto(session, now), status: "revoked" as const, revokedAt: now },
    };
  },
});

/** Resolve delegated authority inside the same query or mutation as the domain work. */
export async function resolveDelegatedActor(
  ctx: QueryCtx | MutationCtx,
  deviceDigest: string,
  requiredScopes: readonly string[],
) {
  assertDigest(deviceDigest);
  const session = await byDigest(
    ctx,
    "agentSessions",
    "by_device_digest",
    deviceDigest,
  );
  if (!session) throw new Error("INVALID_AGENT_SESSION: session was not found.");
  const now = Date.now();
  const status = activeSessionStatus(
    stringField(session, "status"),
    numberField(session, "expiresAt"),
    now,
  );
  if (status === "revoked") throw new Error("AGENT_SESSION_REVOKED: session was revoked.");
  if (status === "expired") {
    throw new Error("AGENT_SESSION_EXPIRED: session expired.");
  }
  const authorSubject = stringField(session, "authorSubject");
  const authorEmail = optionalString(session, "authorEmail");
  if (!isAllowedAuthor(authorSubject, authorEmail)) {
    throw new Error("AUTHOR_REQUIRED: delegated author is no longer allowed.");
  }
  const authorId = idField(session, "authorId") as GenericId<"users"> | undefined;
  const author = authorId ? await ctx.db.get(authorId) as Doc | null : null;
  if (!author || stringField(author, "clerkUserId") !== authorSubject) {
    throw new Error("AUTHOR_REQUIRED: delegated author record is unavailable.");
  }
  const scopes = stringArray(session, "scopes") as AgentScope[];
  if (requiredScopes.some((scope) => !scopes.includes(scope as AgentScope))) {
    throw new Error("INSUFFICIENT_SCOPE: session lacks a required scope.");
  }
  return {
    actorType: "agent" as const,
    agentSessionId: String(session._id),
    authorId: authorId!,
    authorSubject,
    authorEmail,
    agentLabel: stringField(session, "agentLabel"),
    scopes,
    expiresAt: numberField(session, "expiresAt"),
  };
}

/** Resolve a Clerk-OAuth MCP actor after the HTTP bridge verified the token. */
export async function resolveMcpOauthActor(
  ctx: QueryCtx | MutationCtx,
  authorSubject: string,
  requiredScopes: readonly string[],
) {
  if (!authorSubject) throw new Error("INVALID_AGENT_SESSION: OAuth subject is missing.");
  const author = await ctx.db
    .query("users")
    .withIndex("by_clerk_user_id", (query) => query.eq("clerkUserId", authorSubject))
    .first() as Doc | null;
  const authorEmail = author ? optionalString(author, "email") : undefined;
  if (!author || !isAllowedAuthor(authorSubject, authorEmail)) {
    throw new Error("AUTHOR_REQUIRED: OAuth author is not currently allowed.");
  }
  const scopes: AgentScope[] = ["content:read", "content:write"];
  if (requiredScopes.some((scope) => !scopes.includes(scope as AgentScope))) {
    throw new Error("INSUFFICIENT_SCOPE: OAuth MCP session lacks a required scope.");
  }
  return {
    actorType: "agent" as const,
    authorId: author._id as GenericId<"users">,
    authorSubject,
    authorEmail,
    agentLabel: "Clerk OAuth MCP",
    scopes,
  };
}

async function lookupHumanCode(
  ctx: MutationCtx,
  authorSubject: string,
  rawCode: string,
  now: number,
): Promise<{ ok: true; request: Doc } | ReturnType<typeof failure>> {
  const attempt = await ctx.db
    .query("agentHumanCodeAttempts")
    .withIndex("by_author", (query) => query.eq("authorSubject", authorSubject))
    .first() as Doc | null;
  if (attempt && (optionalNumber(attempt, "blockedUntil") ?? 0) > now) {
    return failure("HUMAN_CODE_ATTEMPTS_EXCEEDED");
  }

  let normalized: string;
  try {
    normalized = normalizeHumanCode(rawCode);
  } catch {
    await recordHumanCodeFailure(ctx, authorSubject, attempt, now);
    return failure("INVALID_HUMAN_CODE");
  }
  const digest = digestAgentValue("code", normalized, process.env.AGENT_SESSION_DIGEST_PEPPER);
  const request = await byDigest(
    ctx,
    "agentDeviceRequests",
    "by_human_code_digest",
    digest,
  );
  if (!request) {
    await recordHumanCodeFailure(ctx, authorSubject, attempt, now);
    return failure("INVALID_HUMAN_CODE");
  }
  if (attempt && numberField(attempt, "failedAttempts") > 0) {
    await ctx.db.patch(attempt._id, {
      failedAttempts: 0,
      windowStartedAt: now,
      blockedUntil: undefined,
      updatedAt: now,
    });
  }
  return { ok: true, request };
}

async function recordHumanCodeFailure(
  ctx: MutationCtx,
  authorSubject: string,
  attempt: Doc | null,
  now: number,
) {
  const inWindow = attempt
    && numberField(attempt, "windowStartedAt") + AGENT_SESSION_LIMITS.humanCodeFailureWindowMs > now;
  const failedAttempts = (inWindow ? numberField(attempt, "failedAttempts") : 0) + 1;
  const patch = {
    failedAttempts,
    windowStartedAt: inWindow ? numberField(attempt, "windowStartedAt") : now,
    blockedUntil: failedAttempts >= AGENT_SESSION_LIMITS.maxHumanCodeFailures
      ? now + AGENT_SESSION_LIMITS.humanCodeBlockMs
      : undefined,
    updatedAt: now,
  };
  if (attempt) await ctx.db.patch(attempt._id, patch);
  else {
    await ctx.db.insert("agentHumanCodeAttempts", {
      authorSubject,
      failedAttempts: patch.failedAttempts,
      windowStartedAt: patch.windowStartedAt,
      ...(patch.blockedUntil ? { blockedUntil: patch.blockedUntil } : {}),
      updatedAt: patch.updatedAt,
    });
  }
}

async function expireSessionsAndEnforceGlobalCap(
  ctx: MutationCtx,
  now: number,
) {
  const sessions = await ctx.db
    .query("agentSessions")
    .withIndex("by_active", (query) => query.eq("activeKey", ACTIVE_SESSION_KEY))
    .take(AGENT_SESSION_LIMITS.maxActiveSessions + 1) as Doc[];
  let active = 0;
  for (const session of sessions) {
    if (numberField(session, "expiresAt") <= now) {
      await ctx.db.patch(session._id, { status: "expired", activeKey: undefined, updatedAt: now });
    } else {
      active += 1;
    }
  }
  if (active >= AGENT_SESSION_LIMITS.maxActiveSessions) {
    throw new Error("ACTIVE_SESSION_LIMIT: revoke a session before approving another.");
  }
}

async function expirePendingRequestsAndEnforceCap(ctx: MutationCtx, now: number) {
  const pending = await ctx.db
    .query("agentDeviceRequests")
    .withIndex("by_pending", (query) => query.eq("pendingKey", PENDING_KEY))
    .take(AGENT_SESSION_LIMITS.maxPendingRequests + 1) as Doc[];
  let active = 0;
  for (const request of pending) {
    if (numberField(request, "expiresAt") <= now) {
      await ctx.db.patch(request._id, {
        status: "expired",
        pendingKey: undefined,
        resolvedAt: now,
        updatedAt: now,
      });
    } else {
      active += 1;
    }
  }
  if (active >= AGENT_SESSION_LIMITS.maxPendingRequests) {
    throw new Error("PENDING_REQUEST_LIMIT: too many device requests are pending.");
  }
}

async function recordGlobalPollAttempt(ctx: MutationCtx, now: number) {
  return consumeRateLimit(
    ctx,
    GLOBAL_POLL_KEY,
    AGENT_SESSION_LIMITS.globalPollsPerMinute,
    60_000,
    AGENT_SESSION_LIMITS.globalPollBlockMs,
    now,
  );
}

async function consumeRateLimit(
  ctx: MutationCtx,
  key: string,
  limit: number,
  windowMs: number,
  blockMs: number,
  now: number,
) {
  const row = await ctx.db
    .query("agentRateLimits")
    .withIndex("by_key", (query) => query.eq("key", key))
    .first() as Doc | null;
  if (row && (optionalNumber(row, "blockedUntil") ?? 0) > now) {
    return "RATE_LIMITED";
  }
  const inWindow = row && numberField(row, "windowStartedAt") + windowMs > now;
  const attempts = (inWindow ? numberField(row, "attempts") : 0) + 1;
  const blockedUntil = attempts > limit
    ? now + blockMs
    : undefined;
  const patch = {
    attempts,
    windowStartedAt: inWindow ? numberField(row!, "windowStartedAt") : now,
    blockedUntil,
    updatedAt: now,
  };
  if (row) await ctx.db.patch(row._id, patch);
  else {
    await ctx.db.insert("agentRateLimits", {
      key,
      attempts,
      windowStartedAt: now,
      ...(blockedUntil ? { blockedUntil } : {}),
      updatedAt: now,
    });
  }
  return blockedUntil ? "RATE_LIMITED" : undefined;
}

async function boundedSourceRateKey(
  ctx: MutationCtx,
  sourceDigest: string,
  now: number,
) {
  if (sourceDigest === "fallback") return FALLBACK_CREATE_SOURCE_KEY;
  const desiredKey = `create:source:${sourceDigest}`;
  const existing = await ctx.db
    .query("agentRateLimits")
    .withIndex("by_key", (query) => query.eq("key", desiredKey))
    .first();
  if (existing) return desiredKey;

  const rows = await ctx.db
    .query("agentRateLimits")
    .withIndex("by_updated")
    .order("asc")
    .take(AGENT_SESSION_LIMITS.maxRateLimitBuckets + 1) as Doc[];
  const cutoff = now - AGENT_SESSION_LIMITS.rateLimitBucketRetentionMs;
  const retained: Doc[] = [];
  for (const row of rows) {
    if (numberField(row, "updatedAt") < cutoff) await ctx.db.delete(row._id);
    else retained.push(row);
  }
  if (retained.length < AGENT_SESSION_LIMITS.maxRateLimitBuckets) return desiredKey;

  const fallback = retained.find(
    (row) => stringField(row, "key") === FALLBACK_CREATE_SOURCE_KEY,
  );
  if (!fallback) {
    const removable = retained.find((row) =>
      stringField(row, "key").startsWith("create:source:"),
    );
    if (removable) await ctx.db.delete(removable._id);
  }
  return FALLBACK_CREATE_SOURCE_KEY;
}

async function byDigest(
  ctx: QueryCtx | MutationCtx,
  table: string,
  index: string,
  digest: string,
) {
  const field = index === "by_human_code_digest" ? "humanCodeDigest" : "deviceDigest";
  return await ctx.db
    .query(table)
    .withIndex(index, (query) => query.eq(field, digest))
    .first() as Doc | null;
}

function requestDto(request: Doc) {
  return {
    id: String(request._id),
    agentLabel: stringField(request, "agentLabel"),
    requestedScopes: stringArray(request, "requestedScopes"),
    requestedSessionSeconds: numberField(request, "requestedSessionSeconds"),
    status: stringField(request, "status"),
    createdAt: numberField(request, "createdAt"),
    expiresAt: numberField(request, "expiresAt"),
  };
}

function sessionDto(session: Doc, now: number) {
  return {
    id: String(session._id),
    agentLabel: stringField(session, "agentLabel"),
    scopes: stringArray(session, "scopes"),
    status: activeSessionStatus(
      stringField(session, "status"),
      numberField(session, "expiresAt"),
      now,
    ),
    approvedAt: numberField(session, "approvedAt"),
    expiresAt: numberField(session, "expiresAt"),
    revokedAt: optionalNumber(session, "revokedAt"),
  };
}

function assertDigest(value: string) {
  if (!DIGEST.test(value)) throw new Error("INVALID_DIGEST: invalid internal digest.");
}

function failure(code: string) {
  return { ok: false as const, error: { code } };
}

function errorCode(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /^([A-Z][A-Z0-9_]+):/.exec(message)?.[1] ?? "INVALID_REQUEST";
}

function stringField(doc: Doc, key: string) {
  return typeof doc[key] === "string" ? doc[key] as string : "";
}

function optionalString(doc: Doc, key: string) {
  return typeof doc[key] === "string" && doc[key] ? doc[key] as string : undefined;
}

function stringArray(doc: Doc, key: string) {
  return Array.isArray(doc[key]) ? (doc[key] as unknown[]).map(String) : [];
}

function numberField(doc: Doc, key: string) {
  return typeof doc[key] === "number" ? doc[key] as number : 0;
}

function optionalNumber(doc: Doc, key: string) {
  return typeof doc[key] === "number" ? doc[key] as number : undefined;
}

function idField(doc: Doc, key: string) {
  return typeof doc[key] === "string" ? doc[key] as GenericId<string> : undefined;
}
