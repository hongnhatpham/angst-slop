export const DEVICE_CREATE_ERROR_CODES = {
  "400": ["INVALID_JSON"],
  "409": ["DEVICE_SECRET_COLLISION", "HUMAN_CODE_COLLISION"],
  "413": ["REQUEST_TOO_LARGE"],
  "415": ["JSON_REQUIRED"],
  "422": [
    "INVALID_JSON_BODY",
    "UNKNOWN_FIELD",
    "INVALID_AGENT_LABEL",
    "INVALID_SCOPES",
    "INVALID_SESSION_EXPIRY",
  ],
  "429": ["RATE_LIMITED"],
  "500": ["INTERNAL_ERROR"],
  "503": ["AGENT_SESSIONS_NOT_CONFIGURED", "PENDING_REQUEST_LIMIT"],
} as const;

export const DEVICE_POLL_ERROR_CODES = {
  "400": ["INVALID_JSON"],
  "401": [
    "INVALID_DEVICE_SECRET",
    "INVALID_AGENT_SESSION",
    "AGENT_SESSION_NOT_FOUND",
    "AGENT_SESSION_REVOKED",
    "AGENT_SESSION_EXPIRED",
  ],
  "403": ["DEVICE_REQUEST_DENIED", "AUTHOR_REQUIRED"],
  "410": ["DEVICE_REQUEST_EXPIRED"],
  "413": ["REQUEST_TOO_LARGE"],
  "415": ["JSON_REQUIRED"],
  "422": ["INVALID_JSON_BODY", "UNKNOWN_FIELD"],
  "429": ["RATE_LIMITED", "SLOW_DOWN", "POLL_LIMIT_EXCEEDED"],
  "500": ["INTERNAL_ERROR"],
  "503": ["AGENT_SESSIONS_NOT_CONFIGURED"],
} as const;

/** Runtime mapping shared by the Convex edge and the canonical contract tests. */
export function agentDeviceHttpStatusForCode(code: string) {
  for (const mapping of [DEVICE_CREATE_ERROR_CODES, DEVICE_POLL_ERROR_CODES]) {
    for (const [status, codes] of Object.entries(mapping)) {
      if ((codes as readonly string[]).includes(code)) return Number(status);
    }
  }
  if (code === "INSUFFICIENT_SCOPE") return 403;
  return code.startsWith("INVALID_") ? 422 : 500;
}
