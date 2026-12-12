import { describe, expect, it } from "vitest";
import {
  blocksToMarkdown,
  EDITORIAL_MARKDOWN_LIMITS,
  EditorialMarkdownError,
  markdownToBlocks,
  normalizeEditorialMarkdown,
} from "./editorial-markdown";

describe("editorial Markdown", () => {
  it("normalizes the supported subset into reversible chapter blocks", () => {
    const source = "A **bold** line.\r\n\r\n---\r\n\r\n> A *quiet* reply.";
    const normalized = normalizeEditorialMarkdown(source);

    expect(normalized.blocks).toEqual([
      {
        type: "paragraph",
        text: "A bold line.",
        spans: [{ text: "A " }, { text: "bold", marks: ["bold"] }, { text: " line." }],
      },
      { type: "sceneBreak" },
      {
        type: "blockquote",
        text: "A quiet reply.",
        spans: [{ text: "A " }, { text: "quiet", marks: ["italic"] }, { text: " reply." }],
      },
    ]);
    expect(normalized.markdown).toBe("A **bold** line\\.\n\n---\n\n> A *quiet* reply\\.");
    expect(markdownToBlocks(normalized.markdown)).toEqual(normalized.blocks);
  });

  it("escapes literal Markdown-like prose for lossless round trips", () => {
    const blocks = [
      { type: "paragraph" as const, text: "# Heading with * and [link](url)" },
      {
        type: "blockquote" as const,
        text: "First line\nSecond \\ line",
        spans: [{ text: "First line\nSecond \\ line" }],
      },
    ];

    expect(markdownToBlocks(blocksToMarkdown(blocks))).toEqual([
      { ...blocks[0], spans: [{ text: blocks[0].text }] },
      blocks[1],
    ]);
  });

  it("keeps prose non-empty and rejects unsupported constructs", () => {
    expect(() => markdownToBlocks("---")).toThrowError(
      new EditorialMarkdownError("INVALID_PROSE", "chapter prose cannot be empty."),
    );
    expect(() => markdownToBlocks("# Heading")).toThrow(/UNSUPPORTED_MARKDOWN/);
    expect(() => markdownToBlocks("Unclosed *italic")).toThrow(/UNSUPPORTED_MARKDOWN/);
  });

  it("enforces UTF-8 byte and block limits", () => {
    expect(() => markdownToBlocks("é".repeat(EDITORIAL_MARKDOWN_LIMITS.markdownBytes / 2 + 1)))
      .toThrow(/LIMIT_EXCEEDED: Markdown body is too large/);

    const tooManyBlocks = Array.from(
      { length: EDITORIAL_MARKDOWN_LIMITS.blocks + 1 },
      (_, index) => `Paragraph ${index}`,
    ).join("\n\n");
    expect(() => markdownToBlocks(tooManyBlocks)).toThrow(/LIMIT_EXCEEDED: too many prose blocks/);
  });
});
