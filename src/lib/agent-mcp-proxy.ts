import { verifyClerkToken } from "@clerk/mcp-tools/next";
import { auth } from "@clerk/nextjs/server";
import { AGENT_WRITE_LIMITS } from "./agent-write";
import { agentMcpBridgeMessage } from "./agent-mcp-bridge";
import { delegatedAgentBaseUrl } from "./agent-read-api";
import { hmacSha256Hex } from "./sha256";

export async function handleSiteAgentMcp(request: Request) {
  try {
    if (request.method !== "POST") return methodNotAllowed(request);
    if (!allowedOrigin(request)) return error(request, "ORIGIN_NOT_ALLOWED", 403);

    const authorization = request.headers.get("authorization");
    if (!authorization) return error(request, "AUTH_REQUIRED", 401);
    const headers = forwardedHeaders(request);
    let oauthSubject: string | undefined;
    if (/^Bearer as_[A-Za-z0-9_-]{43}$/.test(authorization)) {
      headers.set("authorization", authorization);
    } else {
      const token = /^Bearer ([^\s,]+)$/.exec(authorization)?.[1];
      if (!token) return error(request, "INVALID_AGENT_SESSION", 401);
      let authInfo: ReturnType<typeof verifyClerkToken>;
      try {
        const clerkAuth = await auth({ acceptsToken: "oauth_token" });
        authInfo = verifyClerkToken(clerkAuth, token);
      } catch {
        return error(request, "INVALID_AGENT_SESSION", 401);
      }
      if (!authInfo) return error(request, "INVALID_AGENT_SESSION", 401);
      oauthSubject = typeof authInfo?.extra?.userId === "string"
        ? authInfo.extra.userId
        : undefined;
      if (!oauthSubject) return error(request, "INVALID_AGENT_SESSION", 401);
      const clientId = typeof authInfo.clientId === "string" ? authInfo.clientId : "";
      if (!allowedOauthClient(clientId)) {
        return error(
          request,
          process.env.AGENT_MCP_ALLOWED_CLIENT_IDS ? "OAUTH_CLIENT_NOT_ALLOWED" : "AGENT_MCP_OAUTH_NOT_CONFIGURED",
          process.env.AGENT_MCP_ALLOWED_CLIENT_IDS ? 403 : 503,
        );
      }
    }

    const body = await boundedJson(request);
    if (oauthSubject) {
      const secret = process.env.AGENT_MCP_BRIDGE_SECRET;
      if (!secret || secret.length < 32) {
        return error(request, "AGENT_MCP_NOT_CONFIGURED", 503);
      }
      const timestamp = String(Date.now());
      headers.set("x-agent-mcp-subject", oauthSubject);
      headers.set("x-agent-mcp-timestamp", timestamp);
      headers.set(
        "x-agent-mcp-signature",
        hmacSha256Hex(secret, agentMcpBridgeMessage(timestamp, oauthSubject, body)),
      );
    }

    const response = await fetch(`${delegatedAgentBaseUrl()}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const responseHeaders = new Headers(response.headers);
    responseHeaders.set("Cache-Control", "private, no-store, max-age=0");
    responseHeaders.set("Pragma", "no-cache");
    responseHeaders.set("Vary", "Authorization, Origin");
    applyCors(request, responseHeaders);
    return new Response(response.body, {
      status: response.status,
      headers: responseHeaders,
    });
  } catch (caught) {
    if (caught instanceof McpProxyError) {
      return error(request, caught.code, caught.status);
    }
    return error(request, "MCP_UPSTREAM_UNAVAILABLE", 502);
  }
}

export function handleSiteAgentMcpOptions(request: Request) {
  if (!allowedOrigin(request)) return error(request, "ORIGIN_NOT_ALLOWED", 403);
  const requestedMethod = request.headers.get("access-control-request-method");
  if (requestedMethod && requestedMethod !== "POST") return methodNotAllowed(request);
  const headers = new Headers({
    Allow: "POST, OPTIONS",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID",
    "Access-Control-Max-Age": "600",
    "Cache-Control": "private, no-store, max-age=0",
    Vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
  });
  applyCors(request, headers);
  return new Response(null, { status: 204, headers });
}

function forwardedHeaders(request: Request) {
  const headers = new Headers({
    Accept: request.headers.get("accept") ?? "application/json, text/event-stream",
    "Content-Type": "application/json",
  });
  for (const name of ["mcp-protocol-version", "mcp-session-id", "last-event-id"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const origin = request.headers.get("origin");
  if (origin) headers.set("origin", origin);
  return headers;
}

async function boundedJson(request: Request) {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    throw new McpProxyError("JSON_REQUIRED", 415);
  }
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > AGENT_WRITE_LIMITS.requestBytes) {
    throw new McpProxyError("REQUEST_TOO_LARGE", 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new McpProxyError("INVALID_JSON", 400);
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > AGENT_WRITE_LIMITS.requestBytes) {
      await reader.cancel();
      throw new McpProxyError("REQUEST_TOO_LARGE", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new McpProxyError("INVALID_JSON", 400);
  }
}

function allowedOauthClient(clientId: string) {
  return new Set(
    (process.env.AGENT_MCP_ALLOWED_CLIENT_IDS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  ).has(clientId);
}

function allowedOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const allowed = new Set([
    new URL(request.url).origin,
    ...(process.env.AGENT_MCP_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((value) => safeOrigin(value.trim()))
      .filter(Boolean),
  ]);
  return allowed.has(safeOrigin(origin));
}

function safeOrigin(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    return url.origin;
  } catch {
    return "";
  }
}

function error(request: Request, code: string, status: number) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store, max-age=0",
    Vary: "Authorization, Origin",
  });
  if (status === 401) {
    headers.set(
      "WWW-Authenticate",
      `Bearer resource_metadata="${new URL(request.url).origin}/.well-known/oauth-protected-resource/api/agent/v1/mcp"`,
    );
  }
  applyCors(request, headers);
  return new Response(JSON.stringify({ error: { code } }), { status, headers });
}

function applyCors(request: Request, headers: Headers) {
  const origin = request.headers.get("origin");
  headers.delete("Access-Control-Allow-Origin");
  if (origin && allowedOrigin(request)) {
    headers.set("Access-Control-Allow-Origin", safeOrigin(origin));
  }
}

function methodNotAllowed(request: Request) {
  const headers = new Headers({ Allow: "POST, OPTIONS", Vary: "Origin" });
  applyCors(request, headers);
  return new Response(null, { status: 405, headers });
}

class McpProxyError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}
