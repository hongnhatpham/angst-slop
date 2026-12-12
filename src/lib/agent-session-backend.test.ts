import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function source(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8");
}

describe("agent-session backend trust boundaries", () => {
  const sessions = source("convex/agentSessions.ts");
  const schema = source("convex/schema.ts");

  it("keeps delegated authorization inside the future command transaction", () => {
    expect(sessions).toContain("export async function resolveDelegatedActor(");
    expect(sessions).not.toContain("export const authorizeSessionInternal");
    expect(sessions).toContain("isAllowedAuthor(authorSubject, authorEmail)");
    expect(sessions).toContain("authorId: authorId!");
  });

  it("consumes the human code before request-id approval", () => {
    expect(schema).toContain("humanCodeDigest: v.optional(v.string())");
    expect(sessions).toContain("humanCodeDigest: undefined");
    expect(sessions).toContain('args: { requestId: v.id("agentDeviceRequests"), scopes:');
    expect(sessions).toContain('args: { requestId: v.id("agentDeviceRequests") }');
    expect(sessions).toContain('stringField(request, "boundAuthorSubject") !== identity.subject');
  });

  it("stores author ownership and checks a global poll gate before lookup", () => {
    expect(schema).toContain('authorId: v.id("users")');
    expect(schema).toContain("authorEmail: v.optional(v.string())");
    expect(schema).toContain("agentRateLimits: defineTable");
    expect(sessions.indexOf("recordGlobalPollAttempt(ctx, now)"))
      .toBeLessThan(sessions.indexOf('"by_device_digest",\n      args.deviceDigest'));
  });

  it("canonicalizes internal creates and administers sessions globally", () => {
    expect(sessions).toContain("const canonical = parseDeviceRequest({");
    expect(sessions).toContain("agentLabel: canonical.agentLabel");
    expect(sessions).toContain("requestedScopes: canonical.scopes");
    expect(sessions).toContain("requestedSessionSeconds: canonical.sessionSeconds");
    expect(schema).toContain("activeKey: v.optional(v.string())");
    expect(schema).toContain('.index("by_created", ["createdAt"])');
    expect(sessions).toContain('.withIndex("by_active", (query) => query.eq("activeKey", ACTIVE_SESSION_KEY))');
    expect(sessions).toContain('.query("agentSessions")\n      .withIndex("by_created")');
    expect(sessions).not.toContain('stringField(session, "authorSubject") !== identity.subject');
  });

  it("uses trusted request metadata for a bounded per-source create throttle", () => {
    expect(sessions).toContain("await ctx.meta.getRequestMetadata()");
    expect(sessions).toContain('digestAgentValue("source", metadata.ip, pepper)');
    expect(sessions).toContain("maxRequestsPerSourceMinute");
    expect(sessions).toContain("maxRateLimitBuckets + 1");
    expect(sessions).toContain("FALLBACK_CREATE_SOURCE_KEY");
    expect(sessions).not.toContain("key: metadata.ip");
    expect(sessions.indexOf("const sourceRateError"))
      .toBeLessThan(sessions.indexOf("const globalRateError"));
  });
});
