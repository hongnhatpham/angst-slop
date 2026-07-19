import { afterEach, describe, expect, it, vi } from "vitest";
import {
  changeSetApi,
  fieldDiffs,
  parseProposal,
} from "./content-change-set-client";

afterEach(() => vi.unstubAllGlobals());

describe("content change-set client", () => {
  it("adds mechanical proposal fields and uses the shared strict parser", () => {
    const result = parseProposal(JSON.stringify({
      label: "Polish synopsis",
      operations: [{
        operationId: "op-1",
        operation: "update",
        target: { type: "story", id: "story-id" },
        expectedRevision: 2,
        patch: { synopsis: "A sharper synopsis." },
      }],
    }), "8a5f7f50-503e-4fcb-a296-7abf3afbfd56");

    expect(result).toMatchObject({
      ok: true,
      request: {
        schemaVersion: 1,
        idempotencyKey: "8a5f7f50-503e-4fcb-a296-7abf3afbfd56",
      },
    });
  });

  it("sends explicit same-origin JSON confirmation for apply", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "set-1" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await changeSetApi.apply("set-1");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/content/change-sets/set-1/apply",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      }),
    );
  });

  it("uses server-normalized after state in field diffs", () => {
    const [diff] = fieldDiffs({
      id: "operation-id",
      order: 0,
      operationId: "op-1",
      targetType: "chapter",
      targetId: "chapter-id",
      expectedRevision: 3,
      patch: { bodyMarkdown: "Line one.\r\n\r\nLine two." },
      before: null,
      after: {
        id: "chapter-id",
        revision: 4,
        storyId: "story-id",
        title: "Chapter",
        slug: "chapter",
        summary: "",
        status: "draft",
        sortOrder: 1,
        bodyMarkdown: "Line one.\n\nLine two.",
      },
    });
    expect(diff.after).toBe("Line one.\n\nLine two.");
  });
});
