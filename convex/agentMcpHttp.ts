import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  httpActionGeneric,
  makeFunctionReference,
} from "convex/server";
import type {
  FunctionReference,
  GenericActionCtx,
  GenericDataModel,
} from "convex/server";
import {
  agentCapabilities,
  AGENT_API_PREFIX,
  openApiDocument,
} from "../src/lib/agent-api-contract";
import { createAgentMcpServer } from "../src/lib/agent-mcp";
import { agentMcpBridgeMessage } from "../src/lib/agent-mcp-bridge";
import type { AgentReadRequest } from "../src/lib/agent-read";
import { hmacSha256Hex } from "../src/lib/sha256";
import type {
  AgentCommandEnvelope,
  AgentContentPackage,
} from "../src/lib/agent-write";
import {
  delegatedDeviceDigest,
  readAgentWriteJson,
} from "./agentWriteHttp";

type ActionCtx = Pick<GenericActionCtx<GenericDataModel>, "runQuery" | "runMutation">;
type DeviceArgs<Request = never> = { deviceDigest: string } & (
  [Request] extends [never] ? object : { request: Request }
);
type OauthArgs<Request = never> = { authorSubject: string } & (
  [Request] extends [never] ? object : { request: Request }
);
type McpActor =
  | { kind: "device"; deviceDigest: string }
  | { kind: "oauth"; authorSubject: string };

function internalRef<
  Kind extends "query" | "mutation",
  Args extends Record<string, unknown>,
>(kind: Kind, name: string) {
  return makeFunctionReference<Kind, Args, unknown>(name) as unknown as FunctionReference<
    Kind,
    "internal",
    Args,
    unknown
  >;
}

const refs = {
  authorizeDevice: internalRef<"query", DeviceArgs>("query", "agentReads:authorizeMcpForDelegated"),
  authorizeOauth: internalRef<"query", OauthArgs>("query", "agentReads:authorizeMcpForOauth"),
  readDevice: internalRef<"query", DeviceArgs<AgentReadRequest>>("query", "agentReads:readForDelegated"),
  readOauth: internalRef<"query", OauthArgs<AgentReadRequest>>("query", "agentReads:readForMcpOauth"),
  commandDevice: internalRef<"mutation", DeviceArgs<AgentCommandEnvelope>>("mutation", "agentWrites:executeCommandForDelegated"),
  commandOauth: internalRef<"mutation", OauthArgs<AgentCommandEnvelope>>("mutation", "agentWrites:executeCommandForMcpOauth"),
  validateDevice: internalRef<"mutation", DeviceArgs<AgentContentPackage>>("mutation", "agentWrites:validatePackageForDelegated"),
  validateOauth: internalRef<"mutation", OauthArgs<AgentContentPackage>>("mutation", "agentWrites:validatePackageForMcpOauth"),
  executeDevice: internalRef<"mutation", DeviceArgs<AgentContentPackage>>("mutation", "agentWrites:executePackageForDelegated"),
  executeOauth: internalRef<"mutation", OauthArgs<AgentContentPackage>>("mutation", "agentWrites:executePackageForMcpOauth"),
  stageDevice: internalRef<"mutation", DeviceArgs<AgentContentPackage>>("mutation", "agentStages:stagePackageForDelegated"),
  stageOauth: internalRef<"mutation", OauthArgs<AgentContentPackage>>("mutation", "agentStages:stagePackageForMcpOauth"),
  latestDevice: internalRef<"query", DeviceArgs>("query", "agentTaskRevert:latestTaskForDelegated"),
  latestOauth: internalRef<"query", OauthArgs>("query", "agentTaskRevert:latestTaskForMcpOauth"),
  revertDevice: internalRef<"mutation", DeviceArgs>("mutation", "agentTaskRevert:revertLatestTaskForDelegated"),
  revertOauth: internalRef<"mutation", OauthArgs>("mutation", "agentTaskRevert:revertLatestTaskForMcpOauth"),
} as const;

export const handleAgentMcp = httpActionGeneric(async (ctx, request) =>
  handleDelegatedAgentMcp(ctx, request));

export const rejectAgentMcpMethod = httpActionGeneric(async () => methodNotAllowed());

export async function handleDelegatedAgentMcp(ctx: ActionCtx, request: Request) {
  let server: ReturnType<typeof createAgentMcpServer> | undefined;
  try {
    if (request.method !== "POST") return methodNotAllowed();
    assertAllowedOrigin(request);
    const parsedBody = await readAgentWriteJson(request);
    const actor = authenticateMcpActor(request, parsedBody);
    await authorizeActor(ctx, actor);

    server = createAgentMcpServer({
      contract: () => ({
        capabilities: agentCapabilities(serversFor(request), "delegated"),
        openapi: openApiDocument(serversFor(request), "delegated"),
      }),
      read: (readRequest) => readForActor(ctx, actor, readRequest),
      executeCommand: (writeRequest) => commandForActor(ctx, actor, writeRequest),
      validatePackage: (writeRequest) => validateForActor(ctx, actor, writeRequest),
      executePackage: (writeRequest) => executeForActor(ctx, actor, writeRequest),
      stagePackage: (writeRequest) => stageForActor(ctx, actor, writeRequest),
      latestAgentTask: () => latestForActor(ctx, actor),
      revertLatestAgentTask: () => revertForActor(ctx, actor),
    });
    const origin = new URL(request.url).origin;
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      allowedHosts: [new URL(request.url).host],
      allowedOrigins: allowedOrigins(request),
      enableDnsRebindingProtection: true,
    });
    await server.connect(transport);
    const response = await transport.handleRequest(request, { parsedBody });
    return privateResponse(response, origin);
  } catch (error) {
    const code = stableErrorCode(error);
    return jsonError(request, code, statusForCode(code));
  } finally {
    await server?.close();
  }
}

function authenticateMcpActor(request: Request, parsedBody: unknown): McpActor {
  if (request.headers.has("authorization")) {
    return { kind: "device", deviceDigest: delegatedDeviceDigest(request) };
  }
  const authorSubject = request.headers.get("x-agent-mcp-subject")?.trim() ?? "";
  const timestamp = request.headers.get("x-agent-mcp-timestamp") ?? "";
  const signature = request.headers.get("x-agent-mcp-signature") ?? "";
  if (!authorSubject && !timestamp && !signature) {
    throw new Error("AUTH_REQUIRED: MCP bearer authorization is required.");
  }
  const secret = process.env.AGENT_MCP_BRIDGE_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("AGENT_MCP_NOT_CONFIGURED: OAuth bridge is unavailable.");
  }
  if (!authorSubject || authorSubject.length > 200 || !/^\d{13}$/.test(timestamp)
    || !/^[a-f0-9]{64}$/.test(signature)) {
    throw new Error("INVALID_AGENT_SESSION: OAuth bridge assertion is invalid.");
  }
  if (Math.abs(Date.now() - Number(timestamp)) > 60_000) {
    throw new Error("AGENT_SESSION_EXPIRED: OAuth bridge assertion expired.");
  }
  const expected = hmacSha256Hex(
    secret,
    agentMcpBridgeMessage(timestamp, authorSubject, parsedBody),
  );
  if (!constantTimeEqual(signature, expected)) {
    throw new Error("INVALID_AGENT_SESSION: OAuth bridge assertion is invalid.");
  }
  return { kind: "oauth", authorSubject };
}

async function authorizeActor(ctx: ActionCtx, actor: McpActor) {
  return actor.kind === "device"
    ? ctx.runQuery(refs.authorizeDevice, { deviceDigest: actor.deviceDigest })
    : ctx.runQuery(refs.authorizeOauth, { authorSubject: actor.authorSubject });
}

async function readForActor(ctx: ActionCtx, actor: McpActor, request: AgentReadRequest) {
  return actor.kind === "device"
    ? ctx.runQuery(refs.readDevice, { deviceDigest: actor.deviceDigest, request })
    : ctx.runQuery(refs.readOauth, { authorSubject: actor.authorSubject, request });
}

async function commandForActor(ctx: ActionCtx, actor: McpActor, request: AgentCommandEnvelope) {
  return actor.kind === "device"
    ? ctx.runMutation(refs.commandDevice, { deviceDigest: actor.deviceDigest, request })
    : ctx.runMutation(refs.commandOauth, { authorSubject: actor.authorSubject, request });
}

async function validateForActor(ctx: ActionCtx, actor: McpActor, request: AgentContentPackage) {
  return actor.kind === "device"
    ? ctx.runMutation(refs.validateDevice, { deviceDigest: actor.deviceDigest, request })
    : ctx.runMutation(refs.validateOauth, { authorSubject: actor.authorSubject, request });
}

async function executeForActor(ctx: ActionCtx, actor: McpActor, request: AgentContentPackage) {
  return actor.kind === "device"
    ? ctx.runMutation(refs.executeDevice, { deviceDigest: actor.deviceDigest, request })
    : ctx.runMutation(refs.executeOauth, { authorSubject: actor.authorSubject, request });
}

async function stageForActor(ctx: ActionCtx, actor: McpActor, request: AgentContentPackage) {
  return actor.kind === "device"
    ? ctx.runMutation(refs.stageDevice, { deviceDigest: actor.deviceDigest, request })
    : ctx.runMutation(refs.stageOauth, { authorSubject: actor.authorSubject, request });
}

async function latestForActor(ctx: ActionCtx, actor: McpActor) {
  return actor.kind === "device"
    ? ctx.runQuery(refs.latestDevice, { deviceDigest: actor.deviceDigest })
    : ctx.runQuery(refs.latestOauth, { authorSubject: actor.authorSubject });
}

async function revertForActor(ctx: ActionCtx, actor: McpActor) {
  return actor.kind === "device"
    ? ctx.runMutation(refs.revertDevice, { deviceDigest: actor.deviceDigest })
    : ctx.runMutation(refs.revertOauth, { authorSubject: actor.authorSubject });
}

function serversFor(request: Request) {
  const delegatedBaseUrl = `${new URL(request.url).origin}${AGENT_API_PREFIX}`;
  const configuredSite = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  return {
    delegatedBaseUrl,
    cookieBaseUrl: `${configuredSite ? safeOrigin(configuredSite) : "https://your-site.example"}${AGENT_API_PREFIX}`,
  };
}

function assertAllowedOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins(request).includes(safeOrigin(origin))) {
    throw new Error("ORIGIN_NOT_ALLOWED: MCP request origin is not allowed.");
  }
}

function allowedOrigins(request: Request) {
  const configured = (process.env.AGENT_MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .map(safeOrigin);
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  return [...new Set([
    ...(site ? [safeOrigin(site)] : []),
    new URL(request.url).origin,
    ...configured,
  ])];
}

function safeOrigin(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
    return url.origin;
  } catch {
    return "https://invalid.example";
  }
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function stableErrorCode(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const matches = [...message.matchAll(/\b([A-Z][A-Z0-9_]{2,}):/g)];
  return matches.at(-1)?.[1] ?? "INTERNAL_ERROR";
}

function statusForCode(code: string) {
  if (code === "AUTH_REQUIRED" || code === "INVALID_AGENT_SESSION"
    || code.startsWith("AGENT_SESSION_")) return 401;
  if (code === "AUTHOR_REQUIRED" || code === "INSUFFICIENT_SCOPE"
    || code === "ORIGIN_NOT_ALLOWED") return 403;
  if (code === "REQUEST_TOO_LARGE") return 413;
  if (code === "JSON_REQUIRED") return 415;
  if (code.endsWith("NOT_CONFIGURED")) return 503;
  return 500;
}

function privateResponse(response: Response, origin: string) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store, max-age=0");
  headers.set("Pragma", "no-cache");
  headers.set("Vary", "Authorization, Origin");
  headers.set("Access-Control-Allow-Origin", origin);
  return new Response(response.body, { status: response.status, headers });
}

function jsonError(request: Request, code: string, status: number) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store, max-age=0",
    Pragma: "no-cache",
    Vary: "Authorization, Origin",
  });
  if (status === 401) {
    headers.set("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadataUrl(request)}"`);
  }
  return new Response(JSON.stringify({ error: { code } }), { status, headers });
}

function resourceMetadataUrl(request: Request) {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const origin = site ? safeOrigin(site) : new URL(request.url).origin;
  return `${origin}/.well-known/oauth-protected-resource/api/agent/v1/mcp`;
}

function methodNotAllowed() {
  return new Response(null, {
    status: 405,
    headers: {
      Allow: "POST",
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}
