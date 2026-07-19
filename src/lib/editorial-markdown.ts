import type { SerializedChapterBlock } from "./chapter-serialization";

export const EDITORIAL_MARKDOWN_LIMITS = {
  markdownBytes: 80_000,
  blocks: 1_000,
} as const;

export type EditorialMarkdownErrorCode =
  | "INVALID_PROSE"
  | "UNSUPPORTED_MARKDOWN"
  | "LIMIT_EXCEEDED";

export class EditorialMarkdownError extends Error {
  constructor(
    readonly code: EditorialMarkdownErrorCode,
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

const ESCAPABLE_MARKDOWN = new Set("\\`*_[\]{}()#+-.!<>".split(""));

export function markdownToBlocks(markdown: string): SerializedChapterBlock[] {
  if (byteLength(markdown) > EDITORIAL_MARKDOWN_LIMITS.markdownBytes) {
    fail("LIMIT_EXCEEDED", "Markdown body is too large.");
  }
  if (!markdown.trim()) fail("INVALID_PROSE", "chapter prose cannot be empty.");

  const unescapedSyntax = markdown.replace(/\\[\\`*_\[\]{}()#+\-.!<>]/g, "");
  if (/<\/?[a-z][\s\S]*>/i.test(unescapedSyntax) || /```|^#{1,6}\s|\[[^\]]+\]\(/m.test(unescapedSyntax)) {
    fail("UNSUPPORTED_MARKDOWN", "Markdown contains unsupported nodes.");
  }

  const blocks: SerializedChapterBlock[] = [];
  for (const raw of markdown.replace(/\r\n?/g, "\n").trim().split(/\n\s*\n/)) {
    const value = raw.trim();
    if (value === "---") {
      blocks.push({ type: "sceneBreak" });
      continue;
    }
    const quote = value.startsWith("> ");
    if (value.startsWith(">") && !quote) {
      fail("UNSUPPORTED_MARKDOWN", "blockquotes must use > followed by a space.");
    }
    if (quote && value.split("\n").some((line) => !line.startsWith("> "))) {
      fail("UNSUPPORTED_MARKDOWN", "each blockquote line must use > followed by a space.");
    }
    const text = quote
      ? value.split("\n").map((line) => line.slice(2)).join("\n")
      : value;
    if (/^\s*(?:[-*+] |\d+\. )/m.test(text)) fail("UNSUPPORTED_MARKDOWN", "lists are unsupported.");
    const spans = inlineSpans(text);
    if (!spans.length || !spans.some((span) => span.text.trim())) continue;
    blocks.push({
      type: quote ? "blockquote" : "paragraph",
      text: spans.map((span) => span.text).join(""),
      spans,
    });
  }

  if (!blocks.some((block) => block.type !== "sceneBreak" && block.text.trim())) {
    fail("INVALID_PROSE", "chapter prose cannot be empty.");
  }
  if (blocks.length > EDITORIAL_MARKDOWN_LIMITS.blocks) {
    fail("LIMIT_EXCEEDED", "too many prose blocks.");
  }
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
    return block.type === "blockquote"
      ? body.split("\n").map((line) => `> ${line}`).join("\n")
      : body;
  }).join("\n\n");
}

export function normalizeEditorialMarkdown(markdown: string) {
  const blocks = markdownToBlocks(markdown);
  return { blocks, markdown: blocksToMarkdown(blocks) };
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
      if (!next || !ESCAPABLE_MARKDOWN.has(next)) {
        fail("UNSUPPORTED_MARKDOWN", "unsupported Markdown escape.");
      }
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
    if (!next || !ESCAPABLE_MARKDOWN.has(next)) {
      fail("UNSUPPORTED_MARKDOWN", "unsupported Markdown escape.");
    }
    value += next;
    index += 1;
  }
  return value;
}

function byteLength(value: string) {
  return new TextEncoder().encode(value).length;
}

function fail(code: EditorialMarkdownErrorCode, detail: string): never {
  throw new EditorialMarkdownError(code, detail);
}
