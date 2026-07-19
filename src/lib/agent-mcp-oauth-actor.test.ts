import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveMcpOauthActor } from "../../convex/agentSessions";

afterEach(() => vi.unstubAllEnvs());

describe("Clerk OAuth MCP actor resolution", () => {
  it("rechecks the author record and current allowlist inside each transaction", async () => {
    vi.stubEnv("ANGST_SLOP_AUTHOR_CLERK_USER_ID", "user_allowed");
    const actor = await resolveMcpOauthActor(ctxWith({
      _id: "users:1",
      clerkUserId: "user_allowed",
      email: "author@example.test",
    }) as never, "user_allowed", ["content:read", "content:write"]);
    expect(actor).toMatchObject({
      authorId: "users:1",
      authorSubject: "user_allowed",
      agentLabel: "Clerk OAuth MCP",
      scopes: ["content:read", "content:write"],
    });
  });

  it("rejects a missing or newly de-allowlisted author and never grants publish", async () => {
    vi.stubEnv("ANGST_SLOP_AUTHOR_CLERK_USER_ID", "someone_else");
    await expect(resolveMcpOauthActor(
      ctxWith({ _id: "users:1", clerkUserId: "user_allowed" }) as never,
      "user_allowed",
      ["content:read"],
    )).rejects.toThrow("AUTHOR_REQUIRED");

    vi.stubEnv("ANGST_SLOP_AUTHOR_CLERK_USER_ID", "user_allowed");
    await expect(resolveMcpOauthActor(
      ctxWith({ _id: "users:1", clerkUserId: "user_allowed" }) as never,
      "user_allowed",
      ["publish"],
    )).rejects.toThrow("INSUFFICIENT_SCOPE");

    await expect(resolveMcpOauthActor(
      ctxWith(null) as never,
      "user_allowed",
      ["content:read"],
    )).rejects.toThrow("AUTHOR_REQUIRED");
  });
});

function ctxWith(user: Record<string, unknown> | null) {
  return {
    db: {
      query: () => ({
        withIndex: (_index: string, build: (range: { eq: () => unknown }) => unknown) => {
          build({ eq: () => ({}) });
          return { first: async () => user };
        },
      }),
    },
  };
}
