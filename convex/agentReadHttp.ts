import { httpActionGeneric, makeFunctionReference } from "convex/server";
import type { FunctionReference } from "convex/server";
import { agentCapabilities, AGENT_API_PREFIX, openApiDocument } from "../src/lib/agent-api-contract";
import {
  AgentReadContractError,
  parseAgentReadUrl,
  type AgentReadResource,
} from "../src/lib/agent-read";
import { digestAgentValue, parseDevicePoll } from "../src/lib/agent-session";

type ReadArgs = { deviceDigest: string; request: unknown };
type ReadResult = unknown;

const delegatedReadRef = makeFunctionReference<"query", ReadArgs, ReadResult>(
  "agentReads:readForDelegated",
) as unknown as FunctionReference<"query", "internal", ReadArgs, ReadResult>;

export const getAgentContract = httpActionGeneric(async (_ctx, request) => {
  const servers = serversFor(request);
  return json(agentCapabilities(servers, "delegated"));
});

export const getAgentOpenApi = httpActionGeneric(async (_ctx, request) => {
  return json(openApiDocument(serversFor(request), "delegated"));
});

/** Raw bearer material exists only in this HTTP action and is immediately digested. */
export const readDelegatedContent = httpActionGeneric(async (ctx, request) => {
  try {
    const url = new URL(request.url);
    const readRequest = readRequestFromUrl(url);
    const deviceSecret = bearerDeviceSecret(request.headers.get("authorization"));
    const deviceDigest = digestAgentValue(
      "device",
      deviceSecret,
      process.env.AGENT_SESSION_DIGEST_PEPPER,
    );
    const result = await ctx.runQuery(delegatedReadRef, {
      deviceDigest,
      request: readRequest,
    });
    return json(result);
  } catch (error) {
    const code = errorCode(error);
    return json({ error: { code } }, statusForCode(code));
  }
});

function readRequestFromUrl(url: URL) {
  const suffix = url.pathname.slice(AGENT_API_PREFIX.length).replace(/^\/+|\/+$/g, "");
  const segments = suffix.split("/").filter(Boolean);
  if (segments.length < 1 || segments.length > 2) {
    throw new HttpError("RESOURCE_NOT_FOUND", 404);
  }
  const resource = segments[0] as AgentReadResource;
  let id: string | undefined;
  try {
    id = segments[1] ? decodeURIComponent(segments[1]) : undefined;
  } catch {
    throw new HttpError("INVALID_RESOURCE_ID", 422);
  }
  return parseAgentReadUrl(url, resource, id);
}

function bearerDeviceSecret(header: string | null) {
  if (!header) throw new HttpError("AUTH_REQUIRED", 401);
  const match = /^Bearer ([^\s,]+)$/.exec(header);
  if (!match) throw new HttpError("INVALID_AGENT_SESSION", 401);
  try {
    return parseDevicePoll({ deviceSecret: match[1] }).deviceSecret;
  } catch {
    throw new HttpError("INVALID_AGENT_SESSION", 401);
  }
}

function serversFor(request: Request) {
  const delegatedBaseUrl = `${new URL(request.url).origin}${AGENT_API_PREFIX}`;
  const configuredSite = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const cookieOrigin = configuredSite ? safeOrigin(configuredSite) : "https://your-site.example";
  return {
    cookieBaseUrl: `${cookieOrigin}${AGENT_API_PREFIX}`,
    delegatedBaseUrl,
  };
}

function safeOrigin(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
    return url.origin;
  } catch {
    return "https://your-site.example";
  }
}

function errorCode(error: unknown) {
  if (error instanceof HttpError || error instanceof AgentReadContractError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  const matches = [...message.matchAll(/\b([A-Z][A-Z0-9_]{2,}):/g)];
  return matches.at(-1)?.[1] ?? "INTERNAL_ERROR";
}

function statusForCode(code: string) {
  if (
    code === "AUTH_REQUIRED"
    || code === "INVALID_AGENT_SESSION"
    || code === "AGENT_SESSION_REVOKED"
    || code === "AGENT_SESSION_EXPIRED"
  ) return 401;
  if (code === "AUTHOR_REQUIRED" || code === "INSUFFICIENT_SCOPE") return 403;
  if (code === "RESOURCE_NOT_FOUND") return 404;
  if (code.includes("TOO_LARGE") || code.includes("LIMIT_EXCEEDED")) return 413;
  if (code.endsWith("NOT_CONFIGURED")) return 503;
  if (code.startsWith("INVALID_") || code === "SEARCH_TOO_LONG") return 422;
  return 500;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, max-age=0",
      Pragma: "no-cache",
      Vary: "Authorization, Cookie",
    },
  });
}

class HttpError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(`${code}: request rejected.`);
  }
}
