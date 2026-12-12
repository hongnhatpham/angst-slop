import { describe, expect, it } from "vitest";
import {
  blocksToMarkdown,
  changeSetRequestChecksum,
  ChangeSetContractError,
  markdownToBlocks,
  parseChangeSetRequest,
} from "./content-change-set";

const request = {
  schemaVersion: 1,
  idempotencyKey: "8a5f7f50-503e-4fcb-a296-7abf3afbfd56",
  label: "Polish the opening",
  operations: [{ operationId: "one", operation: "update", target: { type: "chapter", id: "chapter-id" }, expectedRevision: 0, patch: { title: "Opening", bodyMarkdown: "A **bold** line.\n\n---\n\n> A *quiet* reply." } }],
} as const;

describe("content change-set contract", () => {
  it("normalizes the supported Markdown subset into stored blocks", () => {
    expect(markdownToBlocks(request.operations[0].patch.bodyMarkdown)).toEqual([
      { type: "paragraph", text: "A bold line.", spans: [{ text: "A " }, { text: "bold", marks: ["bold"] }, { text: " line." }] },
      { type: "sceneBreak" },
      { type: "blockquote", text: "A quiet reply.", spans: [{ text: "A " }, { text: "quiet", marks: ["italic"] }, { text: " reply." }] },
    ]);
  });

  it("rejects protected fields, duplicate targets, and unsupported Markdown", () => {
    expect(() => parseChangeSetRequest({ ...request, operations: [{ ...request.operations[0], patch: { status: "published" } }] })).toThrow(/PROTECTED_FIELD/);
    expect(() => parseChangeSetRequest({ ...request, operations: [request.operations[0], { ...request.operations[0], operationId: "two" }] })).toThrow(/DUPLICATE_TARGET/);
    expect(() => markdownToBlocks("<script>alert(1)</script>")).toThrow(ChangeSetContractError);
  });

  it("rejects unknown envelope fields and invalid or empty prose", () => {
    expect(() => parseChangeSetRequest({ ...request, unexpected: true })).toThrow(/UNKNOWN_FIELD/);
    expect(() => parseChangeSetRequest({ ...request, operations: [{ ...request.operations[0], patch: { bodyMarkdown: "  " } }] })).toThrow(/INVALID_PROSE/);
  });

  it("allows optional story subtitle and chapter summary to be cleared", () => {
    expect(parseChangeSetRequest({
      ...request,
      operations: [{
        ...request.operations[0],
        target: { type: "story", id: "story-id" },
        patch: { subtitle: "" },
      }],
    }).operations[0].patch).toEqual({ subtitle: "" });
    expect(parseChangeSetRequest({
      ...request,
      operations: [{ ...request.operations[0], patch: { summary: "" } }],
    }).operations[0].patch).toEqual({ summary: "" });
  });

  it("round-trips the deliberately bounded Markdown subset", () => {
    const blocks = [
      {
        type: "paragraph" as const,
        text: "A * literal, slash \\ and bold, italic, and both.",
        spans: [
          { text: "A * literal, slash \\ and " },
          { text: "bold", marks: ["bold" as const] },
          { text: ", " },
          { text: "italic", marks: ["italic" as const] },
          { text: ", and both", marks: ["bold" as const, "italic" as const] },
          { text: "." },
        ],
      },
      { type: "sceneBreak" as const },
      {
        type: "blockquote" as const,
        text: "First line\nSecond * line",
        spans: [{ text: "First line\nSecond * line" }],
      },
    ];
    const markdown = blocksToMarkdown(blocks);
    expect(markdown).toContain("***, and both***");
    expect(markdownToBlocks(markdown)).toEqual(blocks);
    expect(markdownToBlocks(markdown.replace(/\n/g, "\r\n"))).toEqual(blocks);
  });

  it("round-trips existing prose that resembles unsupported Markdown", () => {
    const blocks = [
      { type: "paragraph" as const, text: "---" },
      { type: "paragraph" as const, text: "- list item" },
      { type: "paragraph" as const, text: "# Heading" },
      { type: "paragraph" as const, text: "[text](https://example.com)" },
      { type: "paragraph" as const, text: "<em>literal</em>" },
    ];

    expect(markdownToBlocks(blocksToMarkdown(blocks))).toEqual(
      blocks.map((block) => ({ ...block, spans: [{ text: block.text }] })),
    );
  });

  it("rejects malformed and unsupported Markdown constructs", () => {
    expect(() => markdownToBlocks("Unclosed *italic")).toThrow(/UNSUPPORTED_MARKDOWN/);
    expect(() => markdownToBlocks("A **nested * mark**")).toThrow(/UNSUPPORTED_MARKDOWN/);
    expect(() => markdownToBlocks("> quote\nnot quote")).toThrow(/UNSUPPORTED_MARKDOWN/);
    expect(() => markdownToBlocks("- list item")).toThrow(/UNSUPPORTED_MARKDOWN/);
  });

  it("uses a collision-resistant canonical request checksum", () => {
    expect(changeSetRequestChecksum({})).toBe(
      "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
    );
    expect(changeSetRequestChecksum({ ...request, label: "iktrqukelctt" }))
      .not.toBe(changeSetRequestChecksum({ ...request, label: "xngcyqnyiabv" }));
  });
});
