import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { handleDelegatedAgentMcp } from "../../convex/agentMcpHttp";
import { agentMcpBridgeMessage } from "./agent-mcp-bridge";
import { hmacSha256Hex } from "./sha256";

const secret = `as_${"a".repeat(43)}`;
const url = "https://example.convex.site/api/agent/v1/mcp";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("hosted agent MCP", () => {
  it("negotiates stateless Streamable HTTP and advertises bounded tools", async () => {
    vi.stubEnv("AGENT_SESSION_DIGEST_PEPPER", "p".repeat(32));
    const runQuery = vi.fn(async () => ({ authorized: true }));
    const response = await handleDelegatedAgentMcp(
      { runQuery, runMutation: vi.fn() } as never,
      mcpRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test-agent", version: "1" },
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = await response.json();
    expect(body.result.serverInfo.name).toBe("haunted-letterbox-content");
    expect(body.result.capabilities.tools).toEqual({ listChanged: true });
    expect(runQuery).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(runQuery.mock.calls)).not.toContain(secret);
  });

  it("executes reads through the delegated query after canonical validation", async () => {
    vi.stubEnv("AGENT_SESSION_DIGEST_PEPPER", "p".repeat(32));
    const result = { resource: "stories", items: [], page: { nextCursor: null } };
    const runQuery = vi.fn(async (reference: unknown, args: Record<string, unknown>) =>
      "request" in args ? result : { authorized: true });
    const response = await handleDelegatedAgentMcp(
      { runQuery, runMutation: vi.fn() } as never,
      mcpRequest({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "content_read",
          arguments: { resource: "stories", limit: 10 },
        },
      }),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.isError).not.toBe(true);
    expect(body.result.structuredContent).toEqual({ result });
    expect(runQuery.mock.calls[1][1]).toMatchObject({
      request: { resource: "stories", limit: 10, cursor: 0 },
    });
  });

  it("returns stable tool errors without leaking backend messages", async () => {
    vi.stubEnv("AGENT_SESSION_DIGEST_PEPPER", "p".repeat(32));
    const runQuery = vi.fn(async (_reference: unknown, args: Record<string, unknown>) => {
      if (!("request" in args)) return { authorized: true };
      throw new Error("REVISION_CONFLICT: raw private backend detail");
    });
    const response = await handleDelegatedAgentMcp(
      { runQuery, runMutation: vi.fn() } as never,
      mcpRequest({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "content_read", arguments: { resource: "stories" } },
      }),
    );

    const body = await response.json();
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toBe('{"error":{"code":"REVISION_CONFLICT"}}');
    expect(JSON.stringify(body)).not.toContain("raw private backend detail");
  });

  it("rejects a missing bearer before MCP negotiation", async () => {
    vi.stubEnv("AGENT_SESSION_DIGEST_PEPPER", "p".repeat(32));
    const response = await handleDelegatedAgentMcp(
      { runQuery: vi.fn(), runMutation: vi.fn() } as never,
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: { code: "AUTH_REQUIRED" } });
    expect(response.headers.get("www-authenticate")).toContain("oauth-protected-resource");
  });

  it("returns 405 for stateless GET/DELETE instead of opening a dead SSE stream", async () => {
    const ctx = { runQuery: vi.fn(), runMutation: vi.fn() } as never;
    for (const method of ["GET", "DELETE"]) {
      const response = await handleDelegatedAgentMcp(ctx, new Request(url, { method }));
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
    }
  });

  it("rejects an unlisted browser Origin before authentication", async () => {
    vi.stubEnv("AGENT_SESSION_DIGEST_PEPPER", "p".repeat(32));
    const response = await handleDelegatedAgentMcp(
      { runQuery: vi.fn(), runMutation: vi.fn() } as never,
      mcpRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
      }, { origin: "https://evil.example" }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { code: "ORIGIN_NOT_ALLOWED" } });
  });

  it("accepts only a fresh, signed Clerk OAuth bridge assertion", async () => {
    const bridgeSecret = "b".repeat(32);
    vi.stubEnv("AGENT_MCP_BRIDGE_SECRET", bridgeSecret);
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "oauth", version: "1" } },
    };
    const timestamp = String(Date.now());
    const subject = "user_oauth";
    const runQuery = vi.fn(async () => ({ authorized: true }));
    const response = await handleDelegatedAgentMcp(
      { runQuery, runMutation: vi.fn() } as never,
      mcpRequest(body, {
        authorization: undefined,
        "x-agent-mcp-subject": subject,
        "x-agent-mcp-timestamp": timestamp,
        "x-agent-mcp-signature": hmacSha256Hex(
          bridgeSecret,
          agentMcpBridgeMessage(timestamp, subject, body),
        ),
      }),
    );
    expect(response.status).toBe(200);
    expect(runQuery).toHaveBeenCalledWith(expect.anything(), { authorSubject: subject });
  });

  it("advertises typed, discriminated write schemas and the embedded OpenAPI contract", async () => {
    vi.stubEnv("AGENT_SESSION_DIGEST_PEPPER", "p".repeat(32));
    const ctx = { runQuery: vi.fn(async () => ({ authorized: true })), runMutation: vi.fn() } as never;
    const toolsResponse = await handleDelegatedAgentMcp(ctx, mcpRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    }));
    const toolsBody = await toolsResponse.json();
    const commandTool = toolsBody.result.tools.find((tool: { name: string }) =>
      tool.name === "content_command");
    const serializedSchema = JSON.stringify(commandTool.inputSchema);
    expect(serializedSchema).toContain("taxonomy.ensure");
    expect(serializedSchema).toContain("chapter.updateContent");
    expect(serializedSchema).not.toContain('"additionalProperties":{}');

    const contractResponse = await handleDelegatedAgentMcp(ctx, mcpRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "content_contract", arguments: {} },
    }));
    const contractBody = await contractResponse.json();
    expect(contractBody.result.structuredContent.result.openapi.openapi).toBe("3.1.1");
    expect(contractBody.result.structuredContent.result.openapi.components.schemas.AgentCommandEnvelope)
      .toBeTruthy();
  });

  it("interoperates with the official client without recurring GET polling", async () => {
    vi.stubEnv("AGENT_SESSION_DIGEST_PEPPER", "p".repeat(32));
    const methods: string[] = [];
    const ctx = { runQuery: vi.fn(async () => ({ authorized: true })), runMutation: vi.fn() } as never;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const original = input instanceof Request
        ? input
        : new Request(input, init);
      const headers = new Headers(original.headers);
      headers.set("host", new URL(original.url).host);
      const request = new Request(original, { headers });
      methods.push(request.method);
      return handleDelegatedAgentMcp(ctx, request);
    }));
    const client = new Client({ name: "official-test", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: `Bearer ${secret}` } },
    });
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toContain("content_read");
    await new Promise((resolve) => setTimeout(resolve, 25));
    await client.close();
    expect(methods.filter((method) => method === "GET").length).toBeLessThanOrEqual(1);
  });
});

function mcpRequest(body: unknown, overrides: Record<string, string | undefined> = {}) {
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${secret}`,
    "content-type": "application/json",
    host: "example.convex.site",
  });
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) headers.delete(name);
    else headers.set(name, value);
  }
  return new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}
