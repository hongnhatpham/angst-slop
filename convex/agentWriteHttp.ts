import { httpActionGeneric, makeFunctionReference } from "convex/server";
import type {
  FunctionReference,
  GenericActionCtx,
  GenericDataModel,
} from "convex/server";
import { agentApiStatusForCode } from "../src/lib/agent-api-contract";
import {
  AGENT_WRITE_LIMITS,
  AgentWriteContractError,
  parseAgentCommandEnvelope,
  parseAgentContentPackage,
  type AgentCommandEnvelope,
  type AgentContentPackage,
} from "../src/lib/agent-write";
import {
  AgentSessionContractError,
  digestAgentValue,
  parseDevicePoll,
} from "../src/lib/agent-session";

type DelegatedArgs<Request> = { deviceDigest: string; request: Request };
type WriteActionCtx = Pick<GenericActionCtx<GenericDataModel>, "runMutation">;
type DelegatedEndpoint = "command" | "package-validate" | "package-execute" | "package-stage";

const executeCommandRef = makeFunctionReference<
  "mutation",
  DelegatedArgs<AgentCommandEnvelope>,
  unknown
>("agentWrites:executeCommandForDelegated") as unknown as FunctionReference<
  "mutation",
  "internal",
  DelegatedArgs<AgentCommandEnvelope>,
  unknown
>;

const validatePackageRef = makeFunctionReference<
  "mutation",
  DelegatedArgs<AgentContentPackage>,
  unknown
>("agentWrites:validatePackageForDelegated") as unknown as FunctionReference<
  "mutation",
  "internal",
  DelegatedArgs<AgentContentPackage>,
  unknown
>;

const executePackageRef = makeFunctionReference<
  "mutation",
  DelegatedArgs<AgentContentPackage>,
  unknown
>("agentWrites:executePackageForDelegated") as unknown as FunctionReference<
  "mutation",
  "internal",
  DelegatedArgs<AgentContentPackage>,
  unknown
>;

const stagePackageRef = makeFunctionReference<
  "mutation",
  DelegatedArgs<AgentContentPackage>,
  unknown
>("agentStages:stagePackageForDelegated") as unknown as FunctionReference<
  "mutation",
  "internal",
  DelegatedArgs<AgentContentPackage>,
  unknown
>;

export const executeDelegatedCommand = httpActionGeneric((ctx, request) =>
  handleDelegatedAgentWrite(ctx, request, "command"));

export const validateDelegatedPackage = httpActionGeneric((ctx, request) =>
  handleDelegatedAgentWrite(ctx, request, "package-validate"));

export const executeDelegatedPackage = httpActionGeneric((ctx, request) =>
  handleDelegatedAgentWrite(ctx, request, "package-execute"));

export const stageDelegatedPackage = httpActionGeneric((ctx, request) =>
  handleDelegatedAgentWrite(ctx, request, "package-stage"));

export async function handleDelegatedAgentWrite(
  ctx: WriteActionCtx,
  request: Request,
  endpoint: DelegatedEndpoint,
) {
  try {
    // Raw bearer material is confined to this edge helper and immediately HMAC-digested.
    const deviceDigest = delegatedDeviceDigest(request);
    const body = await readAgentWriteJson(request);
    if (endpoint === "command") {
      const normalized = parseAgentCommandEnvelope(body);
      const result = await ctx.runMutation(executeCommandRef, {
        deviceDigest,
        request: normalized,
      });
      return json(result);
    }
    const normalized = parseAgentContentPackage(body);
    if (endpoint === "package-execute" && normalized.mode !== "execute") {
      throw new AgentWriteContractError(
        "INVALID_MODE",
        "package execute requires mode execute.",
      );
    }
    if (endpoint === "package-stage" && normalized.mode !== "stage") {
      throw new AgentWriteContractError("INVALID_MODE", "package stage requires mode stage.");
    }
    const ref = endpoint === "package-validate"
      ? validatePackageRef
      : endpoint === "package-stage" ? stagePackageRef : executePackageRef;
    const result = await ctx.runMutation(ref, { deviceDigest, request: normalized });
    return json(result);
  } catch (error) {
    const code = agentWriteHttpErrorCode(error);
    return json({ error: { code } }, agentApiStatusForCode(code));
  }
}

export async function readAgentWriteJson(request: Request) {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    throw new AgentWriteHttpError("JSON_REQUIRED");
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > AGENT_WRITE_LIMITS.requestBytes) {
    throw new AgentWriteHttpError("REQUEST_TOO_LARGE");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new AgentWriteHttpError("INVALID_JSON");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > AGENT_WRITE_LIMITS.requestBytes) {
      await reader.cancel();
      throw new AgentWriteHttpError("REQUEST_TOO_LARGE");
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
    throw new AgentWriteHttpError("INVALID_JSON");
  }
}

export function delegatedDeviceDigest(request: Request) {
  const header = request.headers.get("authorization");
  if (!header) throw new AgentWriteHttpError("AUTH_REQUIRED");
  const match = /^Bearer ([^\s,]+)$/.exec(header);
  if (!match) throw new AgentWriteHttpError("INVALID_AGENT_SESSION");
  try {
    const secret = parseDevicePoll({ deviceSecret: match[1] }).deviceSecret;
    return digestAgentValue(
      "device",
      secret,
      process.env.AGENT_SESSION_DIGEST_PEPPER,
    );
  } catch (error) {
    if (
      error instanceof AgentSessionContractError
      && error.code === "AGENT_SESSIONS_NOT_CONFIGURED"
    ) throw error;
    throw new AgentWriteHttpError("INVALID_AGENT_SESSION");
  }
}

function agentWriteHttpErrorCode(error: unknown) {
  if (
    error instanceof AgentWriteHttpError
    || error instanceof AgentWriteContractError
    || error instanceof AgentSessionContractError
  ) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  const matches = [...message.matchAll(/\b([A-Z][A-Z0-9_]{2,}):/g)];
  return matches.at(-1)?.[1] ?? "INTERNAL_ERROR";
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

class AgentWriteHttpError extends Error {
  constructor(readonly code: string) {
    super(`${code}: request rejected.`);
  }
}
