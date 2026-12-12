import { hmacSha256Hex } from "./sha256";

export const AGENT_SCOPES = ["content:read", "content:write", "publish"] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

export const AGENT_SESSION_LIMITS = {
  requestTtlMs: 10 * 60 * 1_000,
  defaultSessionSeconds: 60 * 60,
  minSessionSeconds: 5 * 60,
  maxSessionSeconds: 24 * 60 * 60,
  pollIntervalMs: 3_000,
  maxPolls: 220,
  globalPollsPerMinute: 300,
  globalPollBlockMs: 60_000,
  maxActiveSessions: 10,
  maxPendingRequests: 100,
  maxRequestsPerMinute: 20,
  maxRequestsPerSourceMinute: 5,
  maxRateLimitBuckets: 256,
  rateLimitBucketRetentionMs: 24 * 60 * 60 * 1_000,
  maxHumanCodeFailures: 8,
  humanCodeFailureWindowMs: 10 * 60 * 1_000,
  humanCodeBlockMs: 15 * 60 * 1_000,
  reviewWindowMs: 2 * 60 * 1_000,
  listLimit: 50,
  maxBodyBytes: 4_096,
  maxAgentLabelLength: 80,
} as const;

const HUMAN_CODE = /^[A-HJ-NP-Z2-9]{8}$/;
const DEVICE_SECRET = /^as_[A-Za-z0-9_-]{43}$/;
const PEPPER_MIN_LENGTH = 32;

export type DeviceRequestInput = {
  agentLabel: string;
  scopes: AgentScope[];
  sessionSeconds: number;
};

export class AgentSessionContractError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}: ${message}`);
  }
}

export function parseDeviceRequest(input: unknown): DeviceRequestInput {
  const value = strictObject(input, ["agentLabel", "scopes", "expiresInSeconds"]);
  if (typeof value.agentLabel !== "string") {
    fail("INVALID_AGENT_LABEL", "agentLabel must be text.");
  }
  const agentLabel = value.agentLabel.trim();
  if (!agentLabel || agentLabel.length > AGENT_SESSION_LIMITS.maxAgentLabelLength) {
    fail("INVALID_AGENT_LABEL", `agentLabel must be 1-${AGENT_SESSION_LIMITS.maxAgentLabelLength} characters.`);
  }
  const scopes = parseScopes(value.scopes ?? ["content:read", "content:write"]);
  const requestedSeconds = value.expiresInSeconds ?? AGENT_SESSION_LIMITS.defaultSessionSeconds;
  if (
    !Number.isInteger(requestedSeconds)
    || (requestedSeconds as number) < AGENT_SESSION_LIMITS.minSessionSeconds
    || (requestedSeconds as number) > AGENT_SESSION_LIMITS.maxSessionSeconds
  ) {
    fail(
      "INVALID_SESSION_EXPIRY",
      `expiresInSeconds must be ${AGENT_SESSION_LIMITS.minSessionSeconds}-${AGENT_SESSION_LIMITS.maxSessionSeconds}.`,
    );
  }
  return { agentLabel, scopes, sessionSeconds: requestedSeconds as number };
}

export function parseDevicePoll(input: unknown) {
  const value = strictObject(input, ["deviceSecret"]);
  if (typeof value.deviceSecret !== "string" || !DEVICE_SECRET.test(value.deviceSecret)) {
    fail("INVALID_DEVICE_SECRET", "deviceSecret is invalid.");
  }
  return { deviceSecret: value.deviceSecret };
}

export function parseApprovalScopes(input: unknown, requested: readonly string[]) {
  const scopes = parseScopes(input);
  const requestedSet = new Set(requested);
  if (scopes.some((scope) => !requestedSet.has(scope))) {
    fail("SCOPE_NOT_REQUESTED", "approval cannot grant a scope the agent did not request.");
  }
  return scopes;
}

export function normalizeHumanCode(value: string) {
  const normalized = value.toUpperCase().replace(/[\s-]+/g, "");
  if (!HUMAN_CODE.test(normalized)) {
    fail("INVALID_HUMAN_CODE", "human code is invalid.");
  }
  return normalized;
}

export function formatHumanCode(value: string) {
  const normalized = normalizeHumanCode(value);
  return `${normalized.slice(0, 4)}-${normalized.slice(4)}`;
}

export function digestAgentValue(
  purpose: "device" | "code" | "source",
  value: string,
  pepper: string | undefined,
) {
  if (!pepper || pepper.length < PEPPER_MIN_LENGTH) {
    fail(
      "AGENT_SESSIONS_NOT_CONFIGURED",
      `AGENT_SESSION_DIGEST_PEPPER must contain at least ${PEPPER_MIN_LENGTH} characters.`,
    );
  }
  return `sha256:${hmacSha256Hex(pepper, `${purpose}:v1:${value}`)}`;
}

export function encodeDeviceSecret(bytes: Uint8Array) {
  if (bytes.length !== 32) {
    throw new Error("device secrets require exactly 32 random bytes");
  }
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `as_${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")}`;
}

export function encodeHumanCode(bytes: Uint8Array) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  if (bytes.length < 8) {
    throw new Error("human codes require at least 8 random bytes");
  }
  return [...bytes.slice(0, 8)].map((byte) => alphabet[byte & 31]).join("");
}

export function activeSessionStatus(
  status: string,
  expiresAt: number,
  now: number,
): "active" | "revoked" | "expired" {
  if (status === "revoked") return "revoked";
  if (status === "expired" || expiresAt <= now) return "expired";
  return "active";
}

function parseScopes(input: unknown): AgentScope[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > AGENT_SCOPES.length) {
    fail("INVALID_SCOPES", "scopes must be a non-empty supported scope list.");
  }
  const scopes = input.map((scope) => {
    if (typeof scope !== "string" || !(AGENT_SCOPES as readonly string[]).includes(scope)) {
      fail("INVALID_SCOPES", "scope is not supported.");
    }
    return scope as AgentScope;
  });
  if (new Set(scopes).size !== scopes.length) {
    fail("INVALID_SCOPES", "scopes cannot contain duplicates.");
  }
  if (!scopes.includes("content:read")) {
    fail("INVALID_SCOPES", "content:read is required.");
  }
  if (scopes.includes("publish") && !scopes.includes("content:write")) {
    fail("INVALID_SCOPES", "publish requires content:write.");
  }
  return AGENT_SCOPES.filter((scope) => scopes.includes(scope));
}

function strictObject(input: unknown, allowed: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    fail("INVALID_JSON_BODY", "request body must be an object.");
  }
  const value = input as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail("UNKNOWN_FIELD", `${key} is not allowed.`);
  }
  return value;
}

function fail(code: string, message: string): never {
  throw new AgentSessionContractError(code, message);
}
