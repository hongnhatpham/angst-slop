import { makeFunctionReference } from "convex/server";
import type { FunctionReference } from "convex/server";
import { NextResponse } from "next/server";
import {
  agentCapabilities,
  AGENT_API_PREFIX,
  openApiDocument,
  type AgentApiServers,
} from "./agent-api-contract";
import {
  AgentReadContractError,
  parseAgentReadUrl,
  type AgentReadRequest,
  type AgentReadResource,
} from "./agent-read";
import { authorizeAdminApi } from "./admin-api";

const authorReadRef = makeFunctionReference<
  "query",
  { request: AgentReadRequest },
  unknown
>("agentReads:readForAuthor") as FunctionReference<
  "query",
  "public",
  { request: AgentReadRequest },
  unknown
>;

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  Vary: "Cookie, Authorization",
};

export async function handleAuthorAgentRead(
  request: Request,
  resource: AgentReadResource,
  id?: string,
) {
  let readRequest: AgentReadRequest;
  try {
    readRequest = parseAgentReadUrl(new URL(request.url), resource, id);
  } catch (error) {
    return agentReadError(error);
  }
  const guard = await authorizeAdminApi(request);
  if (!guard.ok) return guard.response;
  try {
    return agentPrivateJson(await guard.convex.query(authorReadRef, { request: readRequest }));
  } catch (error) {
    return agentReadError(error);
  }
}

export function contractResponse(request: Request) {
  return agentPrivateJson(agentCapabilities(agentServers(request), "author-cookie"));
}

export function openApiResponse(request: Request) {
  return agentPrivateJson(openApiDocument(agentServers(request), "author-cookie"));
}

export function agentPrivateJson(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: PRIVATE_HEADERS });
}

export function agentServers(request: Request): AgentApiServers {
  const cookieBaseUrl = `${new URL(request.url).origin}${AGENT_API_PREFIX}`;
  return {
    cookieBaseUrl,
    delegatedBaseUrl: delegatedAgentBaseUrl(),
  };
}

export function delegatedAgentBaseUrl() {
  const explicit = process.env.NEXT_PUBLIC_CONVEX_SITE_URL?.trim();
  if (explicit) return `${safeOrigin(explicit)}${AGENT_API_PREFIX}`;
  const deployment = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
  if (deployment) {
    try {
      const url = new URL(deployment);
      if (url.hostname.endsWith(".convex.cloud")) {
        url.hostname = url.hostname.replace(/\.convex\.cloud$/, ".convex.site");
        return `${url.origin}${AGENT_API_PREFIX}`;
      }
    } catch {
      // The CMS setup guard reports bad deployment configuration on private reads.
    }
  }
  return `https://your-convex-deployment.convex.site${AGENT_API_PREFIX}`;
}

function safeOrigin(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
    return url.origin;
  } catch {
    return "https://your-convex-deployment.convex.site";
  }
}

function agentReadError(error: unknown) {
  const code = readErrorCode(error);
  return agentPrivateJson({ error: { code } }, statusForReadCode(code));
}

function readErrorCode(error: unknown) {
  if (error instanceof AgentReadContractError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  const matches = [...message.matchAll(/\b([A-Z][A-Z0-9_]{2,}):/g)];
  return matches.at(-1)?.[1] ?? "INTERNAL_ERROR";
}

function statusForReadCode(code: string) {
  if (code === "AUTH_REQUIRED" || code.startsWith("AGENT_SESSION_")) return 401;
  if (
    code === "AUTHOR_REQUIRED"
    || code === "INSUFFICIENT_SCOPE"
    || code === "CROSS_SITE_REQUEST"
    || code === "NOT_FOUND"
  ) return 403;
  if (code === "HOST_MISMATCH") return 400;
  if (code === "RESOURCE_NOT_FOUND") return 404;
  if (code.includes("TOO_LARGE") || code.includes("LIMIT_EXCEEDED")) return 413;
  if (code.endsWith("NOT_CONFIGURED") || code === "CONVEX_TOKEN_UNAVAILABLE") return 503;
  if (code.startsWith("INVALID_") || code === "SEARCH_TOO_LONG") return 422;
  return 500;
}
