import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentMcpBridgeMessage } from "./agent-mcp-bridge";
import { hmacSha256Hex } from "./sha256";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  verify: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@clerk/mcp-tools/next", () => ({ verifyClerkToken: mocks.verify }));
vi.mock("./agent-read-api", () => ({
  delegatedAgentBaseUrl: () => "https://deployment.convex.site/api/agent/v1",
}));

import { handleSiteAgentMcp, handleSiteAgentMcpOptions } from "./agent-mcp-proxy";

const deviceSecret = `as_${"D".repeat(43)}`;

describe("site-edge MCP proxy", () => {
  beforeEach(() => {
    vi.stubEnv("AGENT_MCP_ALLOWED_CLIENT_IDS", "client-1");
    mocks.auth.mockReset().mockResolvedValue({ isAuthenticated: true });
    mocks.verify.mockReset().mockReturnValue({
      token: "oauth-token",
      clientId: "client-1",
      scopes: ["openid"],
      extra: { userId: "user_oauth" },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("proxies an approved device bearer without exposing another credential", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toBe(`Bearer ${deviceSecret}`);
      expect(headers.has("x-agent-mcp-subject")).toBe(false);
      return Response.json({ jsonrpc: "2.0", id: 1, result: {} });
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleSiteAgentMcp(request(`Bearer ${deviceSecret}`));
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://deployment.convex.site/api/agent/v1/mcp",
      expect.objectContaining({ method: "POST", cache: "no-store" }),
    );
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it("verifies Clerk OAuth and replaces the raw token with a short-lived HMAC assertion", async () => {
    const secret = "m".repeat(32);
    vi.stubEnv("AGENT_MCP_BRIDGE_SECRET", secret);
    const body = initializeBody();
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      expect(headers.has("authorization")).toBe(false);
      expect(headers.get("x-agent-mcp-subject")).toBe("user_oauth");
      const timestamp = headers.get("x-agent-mcp-timestamp")!;
      expect(headers.get("x-agent-mcp-signature")).toBe(
        hmacSha256Hex(secret, agentMcpBridgeMessage(timestamp, "user_oauth", body)),
      );
      expect(JSON.stringify(init)).not.toContain("oauth-token");
      return Response.json({ jsonrpc: "2.0", id: 1, result: {} });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleSiteAgentMcp(request("Bearer oauth-token", body));
    expect(response.status).toBe(200);
    expect(mocks.auth).toHaveBeenCalledWith({ acceptsToken: "oauth_token" });
    expect(mocks.verify).toHaveBeenCalledWith(expect.anything(), "oauth-token");
  });

  it("returns standard discovery challenge and rejects hostile browser origins", async () => {
    const missing = await handleSiteAgentMcp(request(undefined));
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toContain(
      'resource_metadata="https://site.test/.well-known/oauth-protected-resource/api/agent/v1/mcp"',
    );

    const hostile = await handleSiteAgentMcp(request(`Bearer ${deviceSecret}`, initializeBody(), {
      origin: "https://evil.example",
    }));
    expect(hostile.status).toBe(403);
    await expect(hostile.json()).resolves.toEqual({ error: { code: "ORIGIN_NOT_ALLOWED" } });
  });

  it("answers browser preflight and pins CORS to the allowed requesting origin", async () => {
    vi.stubEnv("AGENT_MCP_ALLOWED_ORIGINS", "https://agent.example");
    const preflight = await handleSiteAgentMcpOptions(new Request(
      "https://site.test/api/agent/v1/mcp",
      {
        method: "OPTIONS",
        headers: {
          origin: "https://agent.example",
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization, content-type",
        },
      },
    ));
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://agent.example");
    expect(preflight.headers.get("access-control-allow-headers")).toContain("Authorization");

    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok", {
      headers: { "access-control-allow-origin": "https://deployment.convex.site" },
    })));
    const response = await handleSiteAgentMcp(request(
      `Bearer ${deviceSecret}`,
      initializeBody(),
      { origin: "https://agent.example" },
    ));
    expect(response.headers.get("access-control-allow-origin")).toBe("https://agent.example");
  });

  it("rejects an unlisted OAuth client before forwarding", async () => {
    vi.stubEnv("AGENT_MCP_ALLOWED_CLIENT_IDS", "another-client");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleSiteAgentMcp(request("Bearer oauth-token"));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: { code: "OAUTH_CLIENT_NOT_ALLOWED" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops a chunked request once the streaming byte limit is crossed", async () => {
    const chunk = new Uint8Array(130_000);
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const oversized = new Request("https://site.test/api/agent/v1/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${deviceSecret}`,
        "content-type": "application/json",
      },
      body,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    const response = await handleSiteAgentMcp(oversized);
    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
  });
});

function request(
  authorization?: string,
  body: unknown = initializeBody(),
  extraHeaders: Record<string, string> = {},
) {
  return new Request("https://site.test/api/agent/v1/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization ? { authorization } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

function initializeBody() {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "proxy-test", version: "1" },
    },
  };
}
