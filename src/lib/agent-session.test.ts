import { describe, expect, it } from "vitest";
import {
  AGENT_SESSION_LIMITS,
  activeSessionStatus,
  digestAgentValue,
  encodeDeviceSecret,
  encodeHumanCode,
  formatHumanCode,
  parseApprovalScopes,
  parseDevicePoll,
  parseDeviceRequest,
} from "./agent-session";
import { hmacSha256Hex, sha256Hex } from "./sha256";

describe("agent session contract", () => {
  it("parses bounded defaults and canonicalizes scopes", () => {
    expect(parseDeviceRequest({
      agentLabel: "  Writing assistant  ",
      scopes: ["content:write", "content:read"],
    })).toEqual({
      agentLabel: "Writing assistant",
      scopes: ["content:read", "content:write"],
      sessionSeconds: AGENT_SESSION_LIMITS.defaultSessionSeconds,
    });
  });

  it("rejects invalid scope escalation and sessions beyond 24 hours", () => {
    expect(() => parseApprovalScopes(
      ["content:read", "content:write", "publish"],
      ["content:read", "content:write"],
    )).toThrow("SCOPE_NOT_REQUESTED");
    expect(() => parseDeviceRequest({
      agentLabel: "Writer",
      scopes: ["content:read"],
      expiresInSeconds: AGENT_SESSION_LIMITS.maxSessionSeconds + 1,
    })).toThrow("INVALID_SESSION_EXPIRY");
  });

  it("keeps the opaque device value separate from the human code", () => {
    const deviceSecret = encodeDeviceSecret(new Uint8Array(32).fill(7));
    const humanCode = encodeHumanCode(new Uint8Array(8).fill(8));
    expect(deviceSecret).toMatch(/^as_[A-Za-z0-9_-]{43}$/);
    expect(formatHumanCode(humanCode)).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(parseDevicePoll({ deviceSecret })).toEqual({ deviceSecret });
    expect(deviceSecret).not.toContain(humanCode);
  });

  it("uses domain-separated HMAC digests and requires a strong pepper", () => {
    const pepper = "p".repeat(32);
    expect(digestAgentValue("device", "same", pepper)).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(digestAgentValue("device", "same", pepper))
      .not.toBe(digestAgentValue("code", "same", pepper));
    expect(digestAgentValue("source", "same", pepper))
      .not.toBe(digestAgentValue("device", "same", pepper));
    expect(() => digestAgentValue("device", "same", "short")).toThrow(
      "AGENT_SESSIONS_NOT_CONFIGURED",
    );
  });

  it("derives expiry from stored state on every check", () => {
    expect(activeSessionStatus("active", 2_000, 1_999)).toBe("active");
    expect(activeSessionStatus("active", 2_000, 2_000)).toBe("expired");
    expect(activeSessionStatus("revoked", 3_000, 1_000)).toBe("revoked");
  });
});

describe("shared SHA-256", () => {
  it("matches standard SHA-256 and HMAC-SHA-256 vectors", () => {
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(hmacSha256Hex("key", "The quick brown fox jumps over the lazy dog")).toBe(
      "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
    );
  });
});
