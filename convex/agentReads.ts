import { internalQueryGeneric, queryGeneric } from "convex/server";
import { v } from "convex/values";
import { projectAgentRead } from "./agentReadDomain";
import { requireAuthorIdentity } from "./authorAuth";
import { resolveDelegatedActor } from "./agentSessions";

/** Clerk-cookie author entry. No caller-provided actor, scope, or digest. */
export const readForAuthor = queryGeneric({
  args: { request: v.any() },
  handler: async (ctx, args) => {
    await requireAuthorIdentity(ctx);
    return projectAgentRead(ctx, args.request);
  },
});

/** HTTP-edge-only delegated entry; authority is rechecked in this read transaction. */
export const readForDelegated = internalQueryGeneric({
  args: { deviceDigest: v.string(), request: v.any() },
  handler: async (ctx, args) => {
    await resolveDelegatedActor(ctx, args.deviceDigest, ["content:read"]);
    return projectAgentRead(ctx, args.request);
  },
});
