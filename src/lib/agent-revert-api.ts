import { makeFunctionReference } from "convex/server";
import type { FunctionReference } from "convex/server";
import { AdminApiError, authorizeAdminApi, readAdminJson } from "./admin-api";
import { agentApiStatusForCode } from "./agent-api-contract";
import { agentPrivateJson } from "./agent-read-api";

const latestRef = makeFunctionReference<"query", Record<string, never>, unknown>(
  "agentTaskRevert:latestTaskForAuthor",
) as FunctionReference<"query", "public", Record<string, never>, unknown>;
const revertRef = makeFunctionReference<"mutation", Record<string, never>, unknown>(
  "agentTaskRevert:revertLatestTaskForAuthor",
) as FunctionReference<"mutation", "public", Record<string, never>, unknown>;

export async function handleLatestAgentTaskForAuthor(request: Request) {
  const guard = await authorizeAdminApi(request);
  if (!guard.ok) return guard.response;
  try {
    return agentPrivateJson(await guard.convex.query(latestRef, {}));
  } catch (error) {
    return revertError(error);
  }
}

export async function handleRevertLatestAgentTaskForAuthor(request: Request) {
  const guard = await authorizeAdminApi(request, { write: true });
  if (!guard.ok) return guard.response;
  try {
    assertEmptyObject(await readAdminJson(request));
    return agentPrivateJson(await guard.convex.mutation(revertRef, {}));
  } catch (error) {
    return revertError(error);
  }
}

function assertEmptyObject(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("INVALID_JSON_BODY: revert request must be an object.");
  }
  if (Object.keys(value).length > 0) {
    throw new Error("UNKNOWN_FIELD: revert request does not accept fields.");
  }
}

export function revertError(error: unknown) {
  const code = stableErrorCode(error);
  return agentPrivateJson({ error: { code } }, agentApiStatusForCode(code));
}

function stableErrorCode(error: unknown) {
  if (error instanceof AdminApiError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  const matches = [...message.matchAll(/\b([A-Z][A-Z0-9_]{2,}):/g)];
  return matches.at(-1)?.[1] ?? "INTERNAL_ERROR";
}
