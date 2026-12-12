import type { SerializedChapterBlock } from "./chapter-serialization";
import {
  blocksToMarkdown as serializeEditorialMarkdown,
  EDITORIAL_MARKDOWN_LIMITS,
  EditorialMarkdownError,
  markdownToBlocks as parseEditorialMarkdown,
} from "./editorial-markdown";
import { sha256Hex } from "./sha256";

export const CONTENT_CHANGE_SET_SCHEMA_VERSION = 1;
export const CONTENT_CHANGE_SET_LIMITS = {
  operations: 25,
  requestBytes: 250_000,
  markdownBytes: EDITORIAL_MARKDOWN_LIMITS.markdownBytes,
  blocks: EDITORIAL_MARKDOWN_LIMITS.blocks,
} as const;

export type ChangeSetErrorCode =
  | "INVALID_ENVELOPE" | "UNSUPPORTED_SCHEMA_VERSION" | "UNKNOWN_FIELD"
  | "INVALID_IDEMPOTENCY_KEY" | "INVALID_LABEL" | "INVALID_OPERATION"
  | "DUPLICATE_TARGET" | "PROTECTED_FIELD" | "INVALID_PROSE"
  | "UNSUPPORTED_MARKDOWN" | "LIMIT_EXCEEDED";

export class ChangeSetContractError extends Error {
  constructor(readonly code: ChangeSetErrorCode, message: string) { super(`${code}: ${message}`); }
}

export type ChangeSetOperation = {
  operationId: string;
  operation: "update";
  target: { type: "story" | "chapter"; id: string; storySlug?: string; chapterSlug?: string };
  expectedRevision: number;
  patch: Record<string, string>;
};
export type ChangeSetRequest = { schemaVersion: 1; idempotencyKey: string; label: string; operations: ChangeSetOperation[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STORY_FIELDS = new Set(["title", "slug", "subtitle", "synopsis"]);
const CHAPTER_FIELDS = new Set(["title", "slug", "summary", "bodyMarkdown"]);

export function parseChangeSetRequest(input: unknown): ChangeSetRequest {
  limit(input);
  const root = object(input, "request");
  keys(root, ["schemaVersion", "idempotencyKey", "label", "operations"]);
  if (root.schemaVersion !== CONTENT_CHANGE_SET_SCHEMA_VERSION) fail("UNSUPPORTED_SCHEMA_VERSION", "schemaVersion must be 1.");
  if (typeof root.idempotencyKey !== "string" || !UUID.test(root.idempotencyKey)) fail("INVALID_IDEMPOTENCY_KEY", "idempotencyKey must be a UUID.");
  if (typeof root.label !== "string" || !root.label.trim() || root.label.length > 200) fail("INVALID_LABEL", "label is required and at most 200 characters.");
  if (!Array.isArray(root.operations) || root.operations.length === 0) fail("INVALID_OPERATION", "operations are required.");
  if (root.operations.length > CONTENT_CHANGE_SET_LIMITS.operations) fail("LIMIT_EXCEEDED", "too many operations.");
  const targets = new Set<string>();
  const operations = root.operations.map((value, index) => parseOperation(value, index));
  for (const operation of operations) {
    const target = `${operation.target.type}:${operation.target.id}`;
    if (targets.has(target)) fail("DUPLICATE_TARGET", "an aggregate may appear once.");
    targets.add(target);
  }
  return { schemaVersion: 1, idempotencyKey: root.idempotencyKey, label: root.label.trim(), operations };
}

export function changeSetRequestChecksum(value: unknown) {
  return sha256Hex(canonicalJson(value));
}

export function markdownToBlocks(markdown: string): SerializedChapterBlock[] {
  try {
    return parseEditorialMarkdown(markdown);
  } catch (error) {
    if (error instanceof EditorialMarkdownError) {
      throw new ChangeSetContractError(error.code, error.detail);
    }
    throw error;
  }
}

export function blocksToMarkdown(blocks: SerializedChapterBlock[]) {
  return serializeEditorialMarkdown(blocks);
}

function parseOperation(value: unknown, index: number): ChangeSetOperation {
  const item = object(value, `operations[${index}]`); keys(item, ["operationId", "operation", "target", "expectedRevision", "patch"]);
  if (typeof item.operationId !== "string" || !item.operationId.trim()) fail("INVALID_OPERATION", "operationId is required.");
  if (item.operation !== "update") fail("INVALID_OPERATION", "only update operations are supported.");
  const target = object(item.target, "target"); keys(target, ["type", "id", "storySlug", "chapterSlug"]);
  if ((target.type !== "story" && target.type !== "chapter") || typeof target.id !== "string" || !target.id) fail("INVALID_OPERATION", "target type and stable id are required.");
  if ((target.storySlug !== undefined && (typeof target.storySlug !== "string" || !SLUG.test(target.storySlug))) || (target.chapterSlug !== undefined && (typeof target.chapterSlug !== "string" || !SLUG.test(target.chapterSlug)))) fail("INVALID_OPERATION", "target slugs must be lowercase hyphenated text.");
  if (!Number.isInteger(item.expectedRevision) || (item.expectedRevision as number) < 0) fail("INVALID_OPERATION", "expectedRevision must be a non-negative integer.");
  const patch = object(item.patch, "patch"); const allowed = target.type === "story" ? STORY_FIELDS : CHAPTER_FIELDS;
  if (!Object.keys(patch).length) fail("INVALID_OPERATION", "patch cannot be empty.");
  keys(patch, [...allowed], "PROTECTED_FIELD");
  for (const [key, itemValue] of Object.entries(patch)) {
    const clearable = key === "subtitle" || key === "summary";
    if (typeof itemValue !== "string" || (!clearable && !itemValue.trim())) fail(key === "bodyMarkdown" ? "INVALID_PROSE" : "INVALID_OPERATION", `${key} must be non-empty text.`);
    if (key === "slug" && !SLUG.test(itemValue)) fail("INVALID_OPERATION", "slug must be lowercase hyphenated text.");
  }
  if (target.type === "chapter" && "bodyMarkdown" in patch) markdownToBlocks(patch.bodyMarkdown as string);
  return { operationId: item.operationId, operation: "update", target: target as ChangeSetOperation["target"], expectedRevision: item.expectedRevision as number, patch: patch as Record<string, string> };
}
function object(value: unknown, name: string): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) fail("INVALID_ENVELOPE", `${name} must be an object.`); return value as Record<string, unknown>; }
function keys(value: Record<string, unknown>, allowed: string[], code: ChangeSetErrorCode = "UNKNOWN_FIELD") { for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(code, `${key} is not allowed.`); }
function limit(value: unknown) { if (byteLength(JSON.stringify(value)) > CONTENT_CHANGE_SET_LIMITS.requestBytes) fail("LIMIT_EXCEEDED", "request is too large."); }
function byteLength(value: string) { return new TextEncoder().encode(value).length; }
function fail(code: ChangeSetErrorCode, message: string): never { throw new ChangeSetContractError(code, message); }

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
