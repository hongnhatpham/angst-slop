import {
  CONTENT_CHANGE_SET_SCHEMA_VERSION,
  ChangeSetContractError,
  parseChangeSetRequest,
} from "@/lib/content-change-set";

/**
 * Same-origin client for the author change-set API. The workspace and its
 * browser agent both call these routes with session cookies; every request is
 * `same-origin`, JSON, and unwraps the structured `{ error: { code, message } }`
 * envelope into a typed {@link ChangeSetApiError}.
 */

export type ChangeSetStatus = "draft" | "validated" | "applied" | "superseded";

export type ChangeSetSummary = {
  id: string;
  label: string;
  schemaVersion: number;
  status: ChangeSetStatus;
  createdAt: number;
  validatedAt?: number | null;
  appliedAt?: number | null;
};

export type StoryState = {
  id: string;
  revision: number;
  title: string;
  slug: string;
  subtitle: string;
  synopsis: string;
  status: string;
  publishedAt?: number | null;
  latestPublishedAt?: number | null;
};

export type ChapterState = {
  id: string;
  revision: number;
  storyId: string;
  title: string;
  slug: string;
  summary: string;
  status: string;
  sortOrder: number;
  scheduledFor?: number | null;
  publishedAt?: number | null;
  bodyMarkdown: string;
};

export type ChangeSetOperation = {
  id: string;
  order: number;
  operationId: string;
  targetType: "story" | "chapter";
  targetId: string;
  expectedRevision: number;
  patch: Record<string, string>;
  before?: StoryState | ChapterState | null;
  after?: StoryState | ChapterState | null;
  validation?: string[] | null;
  appliedRevision?: number | null;
};

export type ChangeSetValidation = { ok: boolean; errors: string[] };

export type ChangeSetResult = {
  ok: boolean;
  operations: { operationId: string; targetId: string; revision: number }[];
};

export type ChangeSetDetail = ChangeSetSummary & {
  validation?: ChangeSetValidation | null;
  result?: ChangeSetResult | null;
  operations: ChangeSetOperation[];
};

export class ChangeSetApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "ChangeSetApiError";
  }
}

const BASE = "/api/admin/content/change-sets";

async function request<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: "same-origin", ...init });
  } catch {
    throw new ChangeSetApiError("NETWORK_ERROR", 0);
  }
  const data = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const error = (data as { error?: { code?: string; message?: string } } | null)
      ?.error;
    throw new ChangeSetApiError(
      error?.code ?? "REQUEST_FAILED",
      response.status,
      error?.message,
    );
  }
  return data as T;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

export const changeSetApi = {
  list: () => request<ChangeSetSummary[]>(BASE, { method: "GET" }),
  get: (id: string) =>
    request<ChangeSetDetail>(`${BASE}/${encodeURIComponent(id)}`, {
      method: "GET",
    }),
  create: (proposal: unknown) =>
    request<ChangeSetDetail>(BASE, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(proposal),
    }),
  validate: (id: string) =>
    request<ChangeSetDetail>(`${BASE}/${encodeURIComponent(id)}/validate`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: "{}",
    }),
  apply: (id: string) =>
    request<ChangeSetDetail>(`${BASE}/${encodeURIComponent(id)}/apply`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ confirm: true }),
    }),
};

/**
 * Parse pasted agent JSON on the client using the shared contract parser, so
 * the author sees the same structured errors the server would return before a
 * network round-trip. Returns the normalized request ready to stage, injecting
 * a client UUID and schema version only when the author omitted them.
 */
export type ParsedProposal =
  | { ok: true; request: Record<string, unknown>; label: string; operationCount: number }
  | { ok: false; code: string; message: string };

export function parseProposal(text: string, idempotencyKey: string): ParsedProposal {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, code: "EMPTY", message: "Paste an agent proposal to continue." };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return { ok: false, code: "INVALID_JSON", message: describeCode("INVALID_JSON") };
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, code: "INVALID_ENVELOPE", message: describeCode("INVALID_ENVELOPE") };
  }

  // Fill in the two purely mechanical fields an author shouldn't hand-author.
  const withDefaults: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  if (withDefaults.schemaVersion === undefined) {
    withDefaults.schemaVersion = CONTENT_CHANGE_SET_SCHEMA_VERSION;
  }
  if (
    withDefaults.idempotencyKey === undefined ||
    withDefaults.idempotencyKey === ""
  ) {
    withDefaults.idempotencyKey = idempotencyKey;
  }

  try {
    const parsed = parseChangeSetRequest(withDefaults);
    return {
      ok: true,
      request: parsed as unknown as Record<string, unknown>,
      label: parsed.label,
      operationCount: parsed.operations.length,
    };
  } catch (error) {
    if (error instanceof ChangeSetContractError) {
      return { ok: false, code: error.code, message: describeCode(error.code) };
    }
    const message = error instanceof Error ? error.message : "The proposal is not valid.";
    const [code] = message.split(":");
    return { ok: false, code: code || "INVALID_OPERATION", message: describeCode(code) };
  }
}

/** Human-readable copy for the machine-readable error codes across the API. */
const CODE_COPY: Record<string, string> = {
  // Envelope + contract
  INVALID_JSON: "This isn't valid JSON. Check for a stray comma or unquoted value.",
  INVALID_ENVELOPE: "The proposal must be a single JSON object.",
  UNSUPPORTED_SCHEMA_VERSION: "Unsupported schema version. This workspace expects schema version 1.",
  UNKNOWN_FIELD: "The proposal includes a field this workspace doesn't accept.",
  INVALID_IDEMPOTENCY_KEY: "The idempotency key must be a UUID.",
  INVALID_LABEL: "A label is required, up to 200 characters.",
  INVALID_OPERATION: "An operation is malformed or uses an unsupported shape.",
  DUPLICATE_TARGET: "Two operations target the same record. Each record may appear only once.",
  PROTECTED_FIELD: "The proposal tries to change a protected field. Only text fields can be edited here.",
  INVALID_PROSE: "Chapter prose can't be empty.",
  UNSUPPORTED_MARKDOWN:
    "The prose uses Markdown this workspace doesn't support. Only paragraphs, blockquotes, scene breaks (---), bold, and italic are allowed.",
  LIMIT_EXCEEDED: "The proposal is larger than the allowed limit.",
  // Shared guard
  AUTH_REQUIRED: "Your session has expired. Sign in again and retry.",
  AUTHOR_REQUIRED: "This account isn't on the author allowlist.",
  CMS_NOT_CONFIGURED: "The workspace backend isn't fully configured yet.",
  HOST_MISMATCH: "The request was blocked by a same-origin check. Reload and try again.",
  CROSS_SITE_REQUEST: "The request was blocked by a same-origin check. Reload and try again.",
  ORIGIN_REQUIRED: "The request was blocked by a same-origin check. Reload and try again.",
  JSON_REQUIRED: "The request must be sent as JSON.",
  REQUEST_TOO_LARGE: "The proposal is too large to submit.",
  // Change-set lifecycle
  CHANGE_SET_NOT_FOUND: "This change set no longer exists.",
  CHANGE_SET_NOT_VALIDATED: "Validate the change set before applying it.",
  CHANGE_SET_SUPERSEDED: "This change set was superseded and can no longer be validated or applied.",
  CHANGE_SET_CONFLICT: "Live content changed since validation. Re-validate before applying.",
  IDEMPOTENCY_CONFLICT: "That idempotency key was already used for a different proposal.",
  RATE_LIMITED: "Too many operations in a short window. Wait about a minute and retry.",
  APPLY_CONFIRMATION_REQUIRED: "Apply needs an explicit confirmation.",
  // Per-operation validation
  TARGET_NOT_FOUND: "The target record wasn't found. It may have been removed.",
  REVISION_CONFLICT:
    "This record changed since the proposal was exported. Re-export it and rebuild the proposal.",
  SLUG_CONFLICT: "The proposed slug is already used by another record.",
  // Network / fallback
  NETWORK_ERROR: "Couldn't reach the workspace. Check your connection and retry.",
  REQUEST_FAILED: "The request failed. Try again.",
};

export function describeCode(code: string | undefined): string {
  if (!code) return "Something went wrong.";
  if (CODE_COPY[code]) return CODE_COPY[code];
  // Humanize an unknown SCREAMING_SNAKE code as a readable sentence.
  const words = code.toLowerCase().replace(/_/g, " ").trim();
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}.` : "Something went wrong.";
}

/** Short label for a status pill. */
export const STATUS_LABEL: Record<ChangeSetStatus, string> = {
  draft: "Draft",
  validated: "Validated",
  applied: "Applied",
  superseded: "Superseded",
};

/** One-line explanation of what each lifecycle state means for the author. */
export const STATUS_HINT: Record<ChangeSetStatus, string> = {
  draft: "Staged and imported. Validate it against live content before applying.",
  validated: "Checked against live content with no conflicts. Ready to apply.",
  applied: "Written to live content. Before and after states are recorded.",
  superseded: "Replaced by a newer change set. It can no longer be applied.",
};

export const PATCH_FIELD_LABELS: Record<string, string> = {
  title: "Title",
  slug: "Slug",
  subtitle: "Subtitle",
  synopsis: "Synopsis",
  summary: "Summary",
  bodyMarkdown: "Prose",
};

export type FieldDiff = {
  key: string;
  label: string;
  before: string | null;
  after: string;
  changed: boolean;
  isProse: boolean;
};

function stateField(state: StoryState | ChapterState | null | undefined, key: string): string | null {
  if (!state) return null;
  const value = (state as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}

/**
 * Field-level before/after for an operation. Uses the server's captured
 * before/after states once validated; before validation it shows the proposed
 * value against the current (as-exported) state where available.
 */
export function fieldDiffs(operation: ChangeSetOperation): FieldDiff[] {
  return Object.entries(operation.patch).map(([key, proposed]) => {
    const before = stateField(operation.before, key);
    const after = stateField(operation.after, key) ?? proposed;
    return {
      key,
      label: PATCH_FIELD_LABELS[key] ?? key,
      before,
      after,
      changed: before === null ? true : before !== after,
      isProse: key === "bodyMarkdown",
    };
  });
}

export function operationTitle(operation: ChangeSetOperation): string {
  const after = operation.after ?? operation.before;
  const title =
    after && typeof (after as Record<string, unknown>).title === "string"
      ? ((after as Record<string, unknown>).title as string)
      : operation.patch.title;
  return title || operation.operationId;
}
