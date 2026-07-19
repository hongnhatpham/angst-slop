import { httpActionGeneric, makeFunctionReference } from "convex/server";
import type { FunctionReference } from "convex/server";
import {
  AGENT_SESSION_LIMITS,
  AgentSessionContractError,
  digestAgentValue,
  encodeDeviceSecret,
  encodeHumanCode,
  formatHumanCode,
  parseDevicePoll,
  parseDeviceRequest,
  type AgentScope,
} from "../src/lib/agent-session";

type CreateArgs = {
  deviceDigest: string;
  humanCodeDigest: string;
  agentLabel: string;
  requestedScopes: AgentScope[];
  requestedSessionSeconds: number;
};
type CreateResult =
  | { requestId: string; expiresAt: number; intervalMs: number }
  | { ok: false; error: { code: string } };
type PollArgs = { deviceDigest: string };
type PollResult =
  | { status: "pending"; expiresAt: number; intervalMs: number }
  | {
      status: "approved";
      sessionId: string;
      agentLabel: string;
      scopes: AgentScope[];
      expiresAt: number;
    }
  | { ok: false; error: { code: string } };

const createDeviceRequestRef = makeFunctionReference<
  "mutation",
  CreateArgs,
  CreateResult
>("agentSessions:createDeviceRequestInternal") as unknown as FunctionReference<
  "mutation",
  "internal",
  CreateArgs,
  CreateResult
>;

const pollDeviceRequestRef = makeFunctionReference<
  "mutation",
  PollArgs,
  PollResult
>("agentSessions:pollDeviceRequestInternal") as unknown as FunctionReference<
  "mutation",
  "internal",
  PollArgs,
  PollResult
>;

export const createDeviceRequest = httpActionGeneric(async (ctx, request) => {
  try {
    const input = parseDeviceRequest(await readJson(request));
    const pepper = requirePepper();
    const verificationUrl = verificationUri();
    const deviceSecret = encodeDeviceSecret(randomBytes(32));
    const humanCode = encodeHumanCode(randomBytes(8));
    const result = await ctx.runMutation(createDeviceRequestRef, {
      deviceDigest: digestAgentValue("device", deviceSecret, pepper),
      humanCodeDigest: digestAgentValue("code", humanCode, pepper),
      agentLabel: input.agentLabel,
      requestedScopes: input.scopes,
      requestedSessionSeconds: input.sessionSeconds,
    });
    if ("error" in result) {
      return json({ error: result.error }, statusForCode(result.error.code));
    }
    return json({
      deviceSecret,
      userCode: formatHumanCode(humanCode),
      verificationUri: verificationUrl,
      expiresAt: result.expiresAt,
      expiresIn: Math.max(0, Math.floor((result.expiresAt - Date.now()) / 1_000)),
      interval: Math.ceil(result.intervalMs / 1_000),
    }, 201);
  } catch (error) {
    return errorResponse(error);
  }
});

export const pollDeviceRequest = httpActionGeneric(async (ctx, request) => {
  try {
    const input = parseDevicePoll(await readJson(request));
    const result = await ctx.runMutation(pollDeviceRequestRef, {
      deviceDigest: digestAgentValue("device", input.deviceSecret, requirePepper()),
    });
    if ("error" in result) {
      return json({ error: result.error }, statusForCode(result.error.code));
    }
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
});

async function readJson(request: Request) {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    throw new HttpError("JSON_REQUIRED", 415);
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (
    Number.isFinite(contentLength)
    && contentLength > AGENT_SESSION_LIMITS.maxBodyBytes
  ) {
    throw new HttpError("REQUEST_TOO_LARGE", 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError("INVALID_JSON", 400);
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > AGENT_SESSION_LIMITS.maxBodyBytes) {
      await reader.cancel();
      throw new HttpError("REQUEST_TOO_LARGE", 413);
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
    throw new HttpError("INVALID_JSON", 400);
  }
}

function requirePepper() {
  const pepper = process.env.AGENT_SESSION_DIGEST_PEPPER;
  // The shared digest helper performs the exact strength validation.
  digestAgentValue("device", "configuration-check", pepper);
  return pepper!;
}

function verificationUri() {
  const explicit = process.env.AGENT_VERIFICATION_URL?.trim();
  if (explicit) return safeHttpUrl(explicit);
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!site) throw new HttpError("AGENT_SESSIONS_NOT_CONFIGURED", 503);
  return new URL("/admin/agent-access", safeHttpUrl(site)).toString();
}

function safeHttpUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
    return url.toString();
  } catch {
    throw new HttpError("AGENT_SESSIONS_NOT_CONFIGURED", 503);
  }
}

function randomBytes(length: number) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function errorResponse(error: unknown) {
  if (error instanceof HttpError) return json({ error: { code: error.code } }, error.status);
  const code = errorCode(error);
  return json({ error: { code } }, statusForCode(code));
}

function errorCode(error: unknown) {
  if (error instanceof AgentSessionContractError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  const matches = [...message.matchAll(/\b([A-Z][A-Z0-9_]{2,}):/g)];
  return matches.at(-1)?.[1] ?? "INTERNAL_ERROR";
}

function statusForCode(code: string) {
  if (
    code === "INVALID_DEVICE_SECRET"
    || code === "INVALID_AGENT_SESSION"
    || code === "AGENT_SESSION_NOT_FOUND"
    || code === "AGENT_SESSION_REVOKED"
  ) return 401;
  if (code === "DEVICE_REQUEST_DENIED" || code === "INSUFFICIENT_SCOPE") return 403;
  if (code.includes("EXPIRED")) return 410;
  if (code === "RATE_LIMITED" || code === "SLOW_DOWN" || code === "POLL_LIMIT_EXCEEDED") return 429;
  if (code === "REQUEST_TOO_LARGE") return 413;
  if (code === "JSON_REQUIRED") return 415;
  if (code === "AGENT_SESSIONS_NOT_CONFIGURED" || code === "PENDING_REQUEST_LIMIT") return 503;
  if (code.includes("COLLISION")) return 409;
  if (
    code.startsWith("INVALID_")
    || code === "UNKNOWN_FIELD"
  ) return 422;
  return 500;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, max-age=0",
      Pragma: "no-cache",
      Vary: "Authorization",
    },
  });
}

class HttpError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}
