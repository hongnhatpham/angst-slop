import { makeFunctionReference } from "convex/server";
import type { FunctionReference } from "convex/server";
import {
  AGENT_WRITE_LIMITS,
  AgentWriteContractError,
  parseAgentCommandEnvelope,
  parseAgentContentPackage,
  type AgentCommandEnvelope,
  type AgentContentPackage,
} from "./agent-write";
import {
  AdminApiError,
  authorizeAdminApi,
  readAdminJson,
} from "./admin-api";
import { agentApiStatusForCode } from "./agent-api-contract";
import { agentPrivateJson } from "./agent-read-api";

type WriteArgs<Request> = { request: Request };

export const authorAgentWriteRefs = {
  executeCommand: makeFunctionReference<
    "mutation",
    WriteArgs<AgentCommandEnvelope>,
    unknown
  >("agentWrites:executeCommandForAuthor") as FunctionReference<
    "mutation",
    "public",
    WriteArgs<AgentCommandEnvelope>,
    unknown
  >,
  validatePackage: makeFunctionReference<
    "mutation",
    WriteArgs<AgentContentPackage>,
    unknown
  >("agentWrites:validatePackageForAuthor") as FunctionReference<
    "mutation",
    "public",
    WriteArgs<AgentContentPackage>,
    unknown
  >,
  executePackage: makeFunctionReference<
    "mutation",
    WriteArgs<AgentContentPackage>,
    unknown
  >("agentWrites:executePackageForAuthor") as FunctionReference<
    "mutation",
    "public",
    WriteArgs<AgentContentPackage>,
    unknown
  >,
  stagePackage: makeFunctionReference<
    "mutation",
    WriteArgs<AgentContentPackage>,
    unknown
  >("agentStages:stagePackageForAuthor") as FunctionReference<
    "mutation",
    "public",
    WriteArgs<AgentContentPackage>,
    unknown
  >,
} as const;

export type AuthorAgentWriteEndpoint =
  | "command"
  | "package-validate"
  | "package-execute"
  | "package-stage";

export async function handleAuthorAgentWrite(
  request: Request,
  endpoint: AuthorAgentWriteEndpoint,
) {
  const guard = await authorizeAdminApi(request, { write: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readAdminJson(request, AGENT_WRITE_LIMITS.requestBytes);
    if (endpoint === "command") {
      const normalized = parseAgentCommandEnvelope(body);
      const result = await guard.convex.mutation(authorAgentWriteRefs.executeCommand, {
        request: normalized,
      });
      return agentPrivateJson(result);
    }
    const normalized = parseAgentContentPackage(body);
    requireEndpointMode(normalized, endpoint);
    const ref = endpoint === "package-validate"
      ? authorAgentWriteRefs.validatePackage
      : endpoint === "package-stage"
        ? authorAgentWriteRefs.stagePackage
        : authorAgentWriteRefs.executePackage;
    const result = await guard.convex.mutation(ref, { request: normalized });
    return agentPrivateJson(result);
  } catch (error) {
    return agentWriteErrorResponse(error);
  }
}

export function requireEndpointMode(
  contentPackage: AgentContentPackage,
  endpoint: AuthorAgentWriteEndpoint,
) {
  if (endpoint === "package-execute" && contentPackage.mode !== "execute") {
    throw new AgentWriteContractError(
      "INVALID_MODE",
      "package execute requires mode execute.",
    );
  }
  if (endpoint === "package-stage" && contentPackage.mode !== "stage") {
    throw new AgentWriteContractError("INVALID_MODE", "package stage requires mode stage.");
  }
  return contentPackage;
}

export function agentWriteErrorResponse(error: unknown) {
  const code = agentWriteErrorCode(error);
  return agentPrivateJson({ error: { code } }, agentApiStatusForCode(code));
}

export function agentWriteErrorCode(error: unknown) {
  if (error instanceof AgentWriteContractError || error instanceof AdminApiError) {
    return error.code;
  }
  const message = error instanceof Error ? error.message : String(error);
  const matches = [...message.matchAll(/\b([A-Z][A-Z0-9_]{2,}):/g)];
  return matches.at(-1)?.[1] ?? "INTERNAL_ERROR";
}
