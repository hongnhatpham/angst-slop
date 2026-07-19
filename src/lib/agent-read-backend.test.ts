import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function source(path: string) {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

describe("delegated read trust boundary", () => {
  const edge = source("convex/agentReadHttp.ts");
  const entries = source("convex/agentReads.ts");
  const sessions = source("convex/agentSessions.ts");
  const domain = source("convex/agentReadDomain.ts");

  it("keeps raw bearer parsing and HMAC digesting at the HTTP edge", () => {
    expect(edge).toContain('headers.get("authorization")');
    expect(edge).toContain('digestAgentValue(\n      "device"');
    expect(edge.indexOf("digestAgentValue(")).toBeLessThan(edge.indexOf("ctx.runQuery"));
    expect(entries).not.toContain("deviceSecret");
    expect(domain).not.toContain("deviceSecret");
  });

  it("uses a non-public delegated query and a digest-free author query", () => {
    expect(entries).toContain("readForDelegated = internalQueryGeneric");
    expect(entries).toContain("readForAuthor = queryGeneric");
    expect(entries).toContain('args: { request: v.any() }');
    expect(entries).toContain('resolveDelegatedActor(ctx, args.deviceDigest, ["content:read"])');
  });

  it("rechecks session state, author allowlist, and scope in the read transaction", () => {
    expect(sessions).toContain('activeSessionStatus(');
    expect(sessions).toContain('throw new Error("AGENT_SESSION_REVOKED');
    expect(sessions).toContain('throw new Error("AGENT_SESSION_EXPIRED');
    expect(sessions).toContain("isAllowedAuthor(authorSubject, authorEmail)");
    expect(sessions).toContain("requiredScopes.some");
  });

  it("uses the shared machine-contract status mapper at the device edge", () => {
    const sessionHttp = source("convex/agentSessionHttp.ts");
    expect(sessionHttp).toContain("return agentDeviceHttpStatusForCode(code)");
  });

  it("projects only the editorial read allowlist", () => {
    expect(domain).toContain('resource === "taxonomy" ? "tags" : resource');
    expect(domain).not.toContain('query("comments")');
    expect(domain).not.toContain('query("socialAccounts")');
    expect(domain).not.toContain('query("coverAssets")');
  });
});
