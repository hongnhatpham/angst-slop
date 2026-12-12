import type { GenericDataModel, GenericMutationCtx } from "convex/server";
import type { GenericId } from "convex/values";
import { sha256Hex } from "../src/lib/sha256";

type MutationCtx = GenericMutationCtx<GenericDataModel>;
type AgentTaskDoc = Record<string, unknown> & {
  _id: GenericId<"agentTasks">;
  requestChecksum: string;
  resultJson: string;
};

export const AGENT_TASK_LIMITS = {
  idempotencyKeyChars: 200,
  labelBytes: 500,
  agentLabelChars: 120,
  requestBytes: 250_000,
  resultBytes: 250_000,
  // Result plus recovery remain comfortably below Convex's document bound.
  recoveryBytes: 400_000,
  affectedRecords: 200,
  resourceIdChars: 200,
} as const;

export type AgentTaskSource = "author-cookie" | "delegated";
export type AgentTaskKind = "command" | "package";
export type AgentTaskResource = "taxonomy" | "series" | "story" | "chapter";
export type AgentTaskJson =
  | null
  | boolean
  | number
  | string
  | AgentTaskJson[]
  | { [key: string]: AgentTaskJson };

export type AgentTaskAffectedRecord = {
  resource: AgentTaskResource;
  id: string;
  created: boolean;
  beforeRevision?: number;
  resultingRevision: number;
};

export type AgentTaskRecoveryRecord =
  | {
      resource: AgentTaskResource;
      id: string;
      created: false;
      before: { [key: string]: AgentTaskJson };
    }
  | {
      resource: AgentTaskResource;
      id: string;
      created: true;
      /** Data needed to prove a created record is still safe to remove. */
      safety: { [key: string]: AgentTaskJson };
    };

export type AgentTaskRecovery = {
  records: AgentTaskRecoveryRecord[];
};

export type AgentTaskInput = {
  authorId: GenericId<"users">;
  source: AgentTaskSource;
  agentSessionId?: GenericId<"agentSessions">;
  agentLabel?: string;
  kind: AgentTaskKind;
  label: string;
  idempotencyKey: string;
  /** Parsed command or package envelope. It is checksummed but never stored. */
  request: AgentTaskJson;
};

export type AgentTaskCompletion<Result extends AgentTaskJson> = {
  result: Result;
  affectedRecords: AgentTaskAffectedRecord[];
  recovery: AgentTaskRecovery;
};

export type AgentTaskResult<Result extends AgentTaskJson> = {
  agentTaskId: string;
  replayed: boolean;
  result: Result;
};

/**
 * Runs inside the caller's mutation. Convex commits the domain writes performed
 * by `execute` and this completion record atomically, or commits neither.
 */
export async function runAgentTaskIdempotently<Result extends AgentTaskJson>(
  ctx: MutationCtx,
  input: AgentTaskInput,
  execute: () => Promise<AgentTaskCompletion<Result>>,
): Promise<AgentTaskResult<Result>> {
  const normalized = normalizeInput(input);
  const requestChecksum = canonicalAgentTaskChecksum(input.request);
  const lookupKey = agentTaskLookupKey(input.authorId, normalized.idempotencyKey);
  const existing = await ctx.db
    .query("agentTasks")
    .withIndex("by_lookup_key", (query) => query.eq("lookupKey", lookupKey))
    .unique() as AgentTaskDoc | null;

  if (existing) {
    if (existing.requestChecksum !== requestChecksum) {
      throw new Error(
        "IDEMPOTENCY_CONFLICT: idempotency key was already used for another request.",
      );
    }
    return {
      agentTaskId: String(existing._id),
      replayed: true,
      result: parseRecordedResult(existing.resultJson) as Result,
    };
  }

  const completion = await execute();
  const affectedRecords = validateAffectedRecords(completion.affectedRecords);
  assertNoSecretFields(completion.result, "result");
  const resultJson = canonicalJson(completion.result);
  assertByteLimit(resultJson, AGENT_TASK_LIMITS.resultBytes, "AGENT_TASK_RESULT_TOO_LARGE");
  const recovery = validateRecovery(completion.recovery, affectedRecords);
  const recoveryJson = canonicalJson(recovery);
  assertByteLimit(
    recoveryJson,
    AGENT_TASK_LIMITS.recoveryBytes,
    "AGENT_TASK_RECOVERY_TOO_LARGE",
  );
  const now = Date.now();
  const agentTaskId = await ctx.db.insert("agentTasks", {
    authorId: input.authorId,
    lookupKey,
    idempotencyKey: normalized.idempotencyKey,
    requestChecksum,
    source: input.source,
    ...(input.agentSessionId ? { agentSessionId: input.agentSessionId } : {}),
    ...(normalized.agentLabel ? { agentLabel: normalized.agentLabel } : {}),
    kind: input.kind,
    label: normalized.label,
    status: "completed",
    resultJson,
    recoveryJson,
    affectedRecords,
    createdAt: now,
    completedAt: now,
  });

  return {
    agentTaskId: String(agentTaskId),
    replayed: false,
    result: completion.result,
  };
}

export function canonicalAgentTaskChecksum(request: AgentTaskJson) {
  const canonical = canonicalJson(request);
  assertByteLimit(canonical, AGENT_TASK_LIMITS.requestBytes, "AGENT_TASK_REQUEST_TOO_LARGE");
  return sha256Hex(canonical);
}

export function agentTaskLookupKey(
  authorId: GenericId<"users">,
  idempotencyKey: string,
) {
  const author = String(authorId);
  return `${author.length}:${author}:${idempotencyKey}`;
}

function normalizeInput(input: AgentTaskInput) {
  if (input.source !== "author-cookie" && input.source !== "delegated") {
    throw new Error("INVALID_AGENT_TASK_SOURCE: unsupported agent task source.");
  }
  if (input.kind !== "command" && input.kind !== "package") {
    throw new Error("INVALID_AGENT_TASK_KIND: unsupported agent task kind.");
  }
  const idempotencyKey = boundedText(
    input.idempotencyKey,
    AGENT_TASK_LIMITS.idempotencyKeyChars,
    "INVALID_IDEMPOTENCY_KEY",
  );
  const label = boundedUtf8Text(
    input.label,
    AGENT_TASK_LIMITS.labelBytes,
    "INVALID_AGENT_TASK_LABEL",
  );
  const agentLabel = input.agentLabel === undefined
    ? undefined
    : boundedText(
        input.agentLabel,
        AGENT_TASK_LIMITS.agentLabelChars,
        "INVALID_AGENT_LABEL",
      );
  return { idempotencyKey, label, agentLabel };
}

function validateAffectedRecords(records: AgentTaskAffectedRecord[]) {
  if (!Array.isArray(records)) {
    throw new Error("INVALID_AFFECTED_RECORDS: affected records must be an array.");
  }
  if (records.length > AGENT_TASK_LIMITS.affectedRecords) {
    throw new Error("AGENT_TASK_AFFECTED_LIMIT: too many affected records.");
  }
  const seen = new Set<string>();
  return records.map((record) => {
    if (!isAgentTaskResource(record.resource)) {
      throw new Error("INVALID_AFFECTED_RECORD: unsupported affected resource.");
    }
    const id = boundedText(
      record.id,
      AGENT_TASK_LIMITS.resourceIdChars,
      "INVALID_AFFECTED_RECORD",
    );
    const key = `${record.resource}:${id}`;
    if (seen.has(key)) {
      throw new Error("DUPLICATE_AFFECTED_RECORD: an aggregate may be recorded once.");
    }
    seen.add(key);
    assertRevision(record.resultingRevision, "resultingRevision");
    if (record.created) {
      if (record.beforeRevision !== undefined || record.resultingRevision < 1) {
        throw new Error(
          "INVALID_AFFECTED_REVISION: created records have no before revision and start above zero.",
        );
      }
    } else {
      assertRevision(record.beforeRevision, "beforeRevision");
      if (record.resultingRevision !== record.beforeRevision! + 1) {
        throw new Error(
          "INVALID_AFFECTED_REVISION: updated records must advance exactly one revision.",
        );
      }
    }
    return {
      resource: record.resource,
      id,
      created: record.created,
      ...(record.beforeRevision === undefined
        ? {}
        : { beforeRevision: record.beforeRevision }),
      resultingRevision: record.resultingRevision,
    };
  });
}

function validateRecovery(
  recovery: AgentTaskRecovery,
  affectedRecords: AgentTaskAffectedRecord[],
): AgentTaskRecovery {
  if (!recovery || !Array.isArray(recovery.records)) {
    throw new Error("INVALID_AGENT_TASK_RECOVERY: recovery records are required.");
  }
  if (recovery.records.length !== affectedRecords.length) {
    throw new Error(
      "INVALID_AGENT_TASK_RECOVERY: every affected record needs one recovery record.",
    );
  }
  const affectedByKey = new Map(
    affectedRecords.map((record) => [`${record.resource}:${record.id}`, record]),
  );
  const seen = new Set<string>();
  const records = recovery.records.map((record) => {
    if (!isAgentTaskResource(record.resource)) {
      throw new Error("INVALID_AGENT_TASK_RECOVERY: unsupported recovery resource.");
    }
    const id = boundedText(
      record.id,
      AGENT_TASK_LIMITS.resourceIdChars,
      "INVALID_AGENT_TASK_RECOVERY",
    );
    const key = `${record.resource}:${id}`;
    const affected = affectedByKey.get(key);
    if (!affected || seen.has(key) || affected.created !== record.created) {
      throw new Error(
        "INVALID_AGENT_TASK_RECOVERY: recovery must match each affected record exactly once.",
      );
    }
    seen.add(key);
    if (record.created) {
      assertPlainJsonObject(record.safety, "created-record safety metadata");
      if (Object.keys(record.safety).length === 0) {
        throw new Error(
          "INVALID_AGENT_TASK_RECOVERY: created-record safety metadata cannot be empty.",
        );
      }
      assertNoSecretFields(record.safety, "created-record safety metadata");
      return { resource: record.resource, id, created: true as const, safety: record.safety };
    }
    assertPlainJsonObject(record.before, "updated-record before snapshot");
    assertNoSecretFields(record.before, "updated-record before snapshot");
    return { resource: record.resource, id, created: false as const, before: record.before };
  });
  return { records };
}

function canonicalJson(value: AgentTaskJson): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("INVALID_AGENT_TASK_JSON: numbers must be finite.");
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (typeof value !== "object") {
    throw new Error("INVALID_AGENT_TASK_JSON: value must be JSON-compatible.");
  }
  const record = value as Record<string, AgentTaskJson>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

const FORBIDDEN_SECRET_KEYS = new Set([
  "authorization",
  "bearertoken",
  "devicedigest",
  "devicesecret",
  "humanCodeDigest".toLowerCase(),
  "humancode",
  "sessiontoken",
  "clerktoken",
  "convextoken",
  "agentcapability",
]);

function assertNoSecretFields(value: AgentTaskJson, location: string) {
  if (Array.isArray(value)) {
    for (const item of value) assertNoSecretFields(item, location);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (FORBIDDEN_SECRET_KEYS.has(normalizedKey)) {
      throw new Error(
        `AGENT_TASK_SECRET_FORBIDDEN: ${location} cannot contain credential material.`,
      );
    }
    assertNoSecretFields(item, location);
  }
}

function assertPlainJsonObject(
  value: AgentTaskJson,
  name: string,
): asserts value is { [key: string]: AgentTaskJson } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`INVALID_AGENT_TASK_RECOVERY: ${name} must be an object.`);
  }
}

function parseRecordedResult(value: string) {
  try {
    return JSON.parse(value) as AgentTaskJson;
  } catch {
    throw new Error("INVALID_AGENT_TASK_RESULT: recorded result is not valid JSON.");
  }
}

function boundedText(value: string, maximum: number, code: string) {
  if (typeof value !== "string") throw new Error(`${code}: value must be text.`);
  const normalized = value.trim();
  if (!normalized || normalized.length > maximum) {
    throw new Error(`${code}: value must contain 1 to ${maximum} characters.`);
  }
  return normalized;
}

function boundedUtf8Text(value: string, maximum: number, code: string) {
  if (typeof value !== "string") throw new Error(`${code}: value must be text.`);
  const normalized = value.trim();
  if (!normalized) throw new Error(`${code}: value is required.`);
  assertByteLimit(normalized, maximum, code);
  return normalized;
}

function assertByteLimit(value: string, maximum: number, code: string) {
  if (new TextEncoder().encode(value).length > maximum) {
    throw new Error(`${code}: value exceeds ${maximum} UTF-8 bytes.`);
  }
}

function assertRevision(value: number | undefined, field: string): asserts value is number {
  if (!Number.isSafeInteger(value) || value! < 0) {
    throw new Error(
      `INVALID_AFFECTED_REVISION: ${field} must be a non-negative safe integer.`,
    );
  }
}

function isAgentTaskResource(value: string): value is AgentTaskResource {
  return value === "taxonomy"
    || value === "series"
    || value === "story"
    || value === "chapter";
}
