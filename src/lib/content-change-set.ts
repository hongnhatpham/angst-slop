import type { SerializedChapterBlock } from "./chapter-serialization";
import { sha256Hex } from "./sha256";

export const CONTENT_CHANGE_SET_SCHEMA_VERSION = 1;
export const CONTENT_CHANGE_SET_LIMITS = {
  operations: 25,
  requestBytes: 250_000,
  markdownBytes: 80_000,
  blocks: 1_000,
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
const ESCAPABLE_MARKDOWN = new Set("\\`*_[\]{}()#+-.!<>".split(""));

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
  if (byteLength(markdown) > CONTENT_CHANGE_SET_LIMITS.markdownBytes) fail("LIMIT_EXCEEDED", "Markdown body is too large.");
  if (!markdown.trim()) fail("INVALID_PROSE", "chapter prose cannot be empty.");
  const unescapedSyntax = markdown.replace(/\\[\\`*_\[\]{}()#+\-.!<>]/g, "");
  if (/<\/?[a-z][\s\S]*>/i.test(unescapedSyntax) || /```|^#{1,6}\s|\[[^\]]+\]\(/m.test(unescapedSyntax)) fail("UNSUPPORTED_MARKDOWN", "Markdown contains unsupported nodes.");
  const blocks: SerializedChapterBlock[] = [];
  for (const raw of markdown.replace(/\r\n?/g, "\n").trim().split(/\n\s*\n/)) {
    const value = raw.trim();
    if (value === "---") { blocks.push({ type: "sceneBreak" }); continue; }
    const quote = value.startsWith("> ");
    if (value.startsWith(">") && !quote) fail("UNSUPPORTED_MARKDOWN", "blockquotes must use > followed by a space.");
    if (quote && value.split("\n").some((line) => !line.startsWith("> "))) {
      fail("UNSUPPORTED_MARKDOWN", "each blockquote line must use > followed by a space.");
    }
    const text = quote ? value.split("\n").map((line) => line.slice(2)).join("\n") : value;
    if (/^\s*(?:[-*+] |\d+\. )/m.test(text)) fail("UNSUPPORTED_MARKDOWN", "lists are unsupported.");
    const spans = inlineSpans(text);
    if (!spans.length || !spans.some((span) => span.text.trim())) continue;
    blocks.push({ type: quote ? "blockquote" : "paragraph", text: spans.map((span) => span.text).join(""), spans });
  }
  if (!blocks.some((block) => block.type !== "sceneBreak" && block.text.trim())) fail("INVALID_PROSE", "chapter prose cannot be empty.");
  if (blocks.length > CONTENT_CHANGE_SET_LIMITS.blocks) fail("LIMIT_EXCEEDED", "too many prose blocks.");
  return blocks;
}

export function blocksToMarkdown(blocks: SerializedChapterBlock[]) {
  return blocks.map((block) => {
    if (block.type === "sceneBreak") return "---";
    const body = (block.spans ?? [{ text: block.text }]).map((span) => {
      const text = escapeLiteralText(span.text);
      const bold = span.marks?.includes("bold");
      const italic = span.marks?.includes("italic");
      if (bold && italic) return `***${text}***`;
      if (bold) return `**${text}**`;
      if (italic) return `*${text}*`;
      return text;
    }).join("");
    return block.type === "blockquote" ? body.split("\n").map((line) => `> ${line}`).join("\n") : body;
  }).join("\n\n");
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
function inlineSpans(text: string) {
  const spans: { text: string; marks?: ("bold" | "italic")[] }[] = [];
  let literal = "";
  const appendLiteral = (value: string) => { literal += value; };
  const flushLiteral = () => {
    if (literal) spans.push({ text: literal });
    literal = "";
  };

  for (let index = 0; index < text.length;) {
    if (text[index] === "\\") {
      const next = text[index + 1];
      if (!next || !ESCAPABLE_MARKDOWN.has(next)) fail("UNSUPPORTED_MARKDOWN", "unsupported Markdown escape.");
      appendLiteral(next);
      index += 2;
      continue;
    }
    if (text[index] !== "*") {
      appendLiteral(text[index]);
      index += 1;
      continue;
    }

    const markerLength = text.startsWith("***", index) ? 3 : text.startsWith("**", index) ? 2 : 1;
    const marker = "*".repeat(markerLength);
    const close = findClosingMarker(text, marker, index + markerLength);
    if (close < 0) fail("UNSUPPORTED_MARKDOWN", "Markdown marks must be balanced or escaped.");
    const markedText = text.slice(index + markerLength, close);
    if (!markedText || markedText.includes("\n") || /(^|[^\\])\*/.test(markedText)) {
      fail("UNSUPPORTED_MARKDOWN", "Markdown marks cannot be empty, nested, or cross lines.");
    }
    flushLiteral();
    spans.push({
      text: unescapeLiteralText(markedText),
      marks: markerLength === 3 ? ["bold", "italic"] : markerLength === 2 ? ["bold"] : ["italic"],
    });
    index = close + markerLength;
  }
  flushLiteral();
  return spans;
}

function findClosingMarker(text: string, marker: string, start: number) {
  for (let index = start; index <= text.length - marker.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
      continue;
    }
    if (text.startsWith(marker, index)) return index;
  }
  return -1;
}

function escapeLiteralText(text: string) {
  return [...text]
    .map((character) => ESCAPABLE_MARKDOWN.has(character) ? `\\${character}` : character)
    .join("");
}

function unescapeLiteralText(text: string) {
  let value = "";
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== "\\") {
      value += text[index];
      continue;
    }
    const next = text[index + 1];
    if (!next || !ESCAPABLE_MARKDOWN.has(next)) fail("UNSUPPORTED_MARKDOWN", "unsupported Markdown escape.");
    value += next;
    index += 1;
  }
  return value;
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
