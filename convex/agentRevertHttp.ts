import { httpActionGeneric, makeFunctionReference } from "convex/server";
import type {
  FunctionReference,
  GenericActionCtx,
  GenericDataModel,
} from "convex/server";
import { agentApiStatusForCode } from "../src/lib/agent-api-contract";
import { delegatedDeviceDigest, readAgentWriteJson } from "./agentWriteHttp";

type ActionCtx = Pick<GenericActionCtx<GenericDataModel>, "runQuery" | "runMutation">;

const latestRef = makeFunctionReference<
  "query",
  { deviceDigest: string },
  unknown
>("agentTaskRevert:latestTaskForDelegated") as unknown as FunctionReference<
  "query",
  "internal",
  { deviceDigest: string },
  unknown
>;
const revertRef = makeFunctionReference<
  "mutation",
  { deviceDigest: string },
  unknown
>("agentTaskRevert:revertLatestTaskForDelegated") as unknown as FunctionReference<
  "mutation",
  "internal",
  { deviceDigest: string },
  unknown
>;

export const getLatestDelegatedAgentTask = httpActionGeneric((ctx, request) =>
  handleDelegatedRevert(ctx, request, "latest"));
export const revertLatestDelegatedAgentTask = httpActionGeneric((ctx, request) =>
  handleDelegatedRevert(ctx, request, "revert"));

export async function handleDelegatedRevert(
  ctx: ActionCtx,
  request: Request,
  operation: "latest" | "revert",
) {
  try {
    const deviceDigest = delegatedDeviceDigest(request);
    if (operation === "revert") assertEmptyObject(await readAgentWriteJson(request));
    const result = operation === "latest"
      ? await ctx.runQuery(latestRef, { deviceDigest })
      : await ctx.runMutation(revertRef, { deviceDigest });
    return json(result);
  } catch (error) {
    const code = stableErrorCode(error);
    return json({ error: { code } }, agentApiStatusForCode(code));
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

function stableErrorCode(error: unknown) {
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
      Vary: "Authorization",
    },
  });
}
