import { describe, expect, it } from "vitest";
import {
  AGENT_WRITE_LIMITS,
  AgentWriteContractError,
  parseAgentCommandEnvelope,
  parseAgentContentPackage,
} from "./agent-write";

const IDEMPOTENCY_KEY = "123e4567-e89b-42d3-a456-426614174000";

function envelope(command: unknown) {
  return {
    schemaVersion: 1,
    label: "Editorial change",
    idempotencyKey: IDEMPOTENCY_KEY,
    command,
  };
}

function contentPackage(operations: unknown[]) {
  return {
    schemaVersion: 1,
    label: "Editorial package",
    idempotencyKey: IDEMPOTENCY_KEY,
    mode: "stage",
    operations,
  };
}

function storyCreate(operationId: string, clientRef?: string) {
  return {
    operationId,
    ...(clientRef ? { clientRef } : {}),
    command: {
      type: "story.create",
      input: { title: "Story", slug: `story-${operationId}`, synopsis: "Synopsis" },
    },
  };
}

describe("agent write command contract", () => {
  it("normalizes a stable-ID update and canonical Markdown", () => {
    expect(parseAgentCommandEnvelope(envelope({
      type: "chapter.updateContent",
      input: {
        target: { id: "chapter-1" },
        expectedRevision: 4,
        title: "  New title  ",
        bodyMarkdown: "A **bold** line.\r\n\r\n---\r\n\r\n> A *quiet* reply.",
      },
    }))).toEqual({
      schemaVersion: 1,
      label: "Editorial change",
      idempotencyKey: IDEMPOTENCY_KEY,
      command: {
        type: "chapter.updateContent",
        input: {
          target: { id: "chapter-1" },
          expectedRevision: 4,
          title: "New title",
          bodyMarkdown: "A **bold** line\\.\n\n---\n\n> A *quiet* reply\\.",
        },
      },
    });
  });

  it("rejects package-only client references in a single command", () => {
    expect(() => parseAgentCommandEnvelope(envelope({
      type: "story.update",
      input: { target: { clientRef: "new-story" }, title: "Updated" },
    }))).toThrow("INVALID_REFERENCE");
  });

  it("requires revisions and stable IDs for update-style commands", () => {
    expect(() => parseAgentCommandEnvelope(envelope({
      type: "series.update",
      input: { target: { id: "series-1" }, title: "Changed" },
    }))).toThrow("EXPECTED_REVISION_REQUIRED");

    expect(() => parseAgentContentPackage(contentPackage([
      storyCreate("create-story", "new-story"),
      {
        operationId: "update-story",
        command: {
          type: "story.update",
          input: { target: { clientRef: "new-story" }, title: "Changed" },
        },
      },
    ]))).toThrow("INVALID_REFERENCE");
  });

  it("rejects empty updates, unknown fields, and protected publication fields", () => {
    expect(() => parseAgentCommandEnvelope(envelope({
      type: "taxonomy.update",
      input: { target: { id: "tag-1" }, expectedRevision: 1 },
    }))).toThrow("INVALID_FIELD");
    expect(() => parseAgentCommandEnvelope(envelope({
      type: "story.create",
      input: {
        title: "Story",
        slug: "story",
        synopsis: "Synopsis",
        status: "published",
      },
    }))).toThrow("UNKNOWN_FIELD");
    expect(() => parseAgentCommandEnvelope({
      ...envelope({
        type: "chapter.createDraft",
        input: {
          story: { id: "story-1" },
          title: "Chapter",
          slug: "chapter",
          bodyMarkdown: "Prose.",
        },
      }),
      publishNow: true,
    })).toThrow("UNKNOWN_FIELD");
  });

  it("rejects malformed references and unsupported Markdown", () => {
    expect(() => parseAgentCommandEnvelope(envelope({
      type: "chapter.createDraft",
      input: {
        story: { id: "story-1", clientRef: "story" },
        title: "Chapter",
        slug: "chapter",
        bodyMarkdown: "Prose.",
      },
    }))).toThrow("INVALID_REFERENCE");
    expect(() => parseAgentCommandEnvelope(envelope({
      type: "chapter.createDraft",
      input: {
        story: { id: "story-1" },
        title: "Chapter",
        slug: "chapter",
        bodyMarkdown: "# Heading",
      },
    }))).toThrow("INVALID_MARKDOWN");
  });

  it("enforces UTF-8 field, Markdown, and request bounds", () => {
    expect(() => parseAgentCommandEnvelope(envelope({
      type: "story.create",
      input: {
        title: "Story",
        slug: "story",
        synopsis: "\u00e9".repeat(AGENT_WRITE_LIMITS.maxLongTextBytes / 2 + 1),
      },
    }))).toThrow("LIMIT_EXCEEDED");
    expect(() => parseAgentCommandEnvelope(envelope({
      type: "chapter.createDraft",
      input: {
        story: { id: "story-1" },
        title: "Chapter",
        slug: "chapter",
        bodyMarkdown: "x".repeat(AGENT_WRITE_LIMITS.maxMarkdownBytes + 1),
      },
    }))).toThrow("LIMIT_EXCEEDED");
    expect(() => parseAgentCommandEnvelope(envelope({
      type: "chapter.createDraft",
      input: {
        story: { id: "story-1" },
        title: "Chapter",
        slug: "chapter",
        bodyMarkdown: Array.from(
          { length: AGENT_WRITE_LIMITS.maxMarkdownBlocks + 1 },
          (_, index) => `Paragraph ${index}`,
        ).join("\n\n"),
      },
    }))).toThrow("LIMIT_EXCEEDED");
    expect(() => parseAgentCommandEnvelope({
      ...envelope({ type: "series.create", input: { title: "S", slug: "s" } }),
      label: "x".repeat(AGENT_WRITE_LIMITS.requestBytes),
    })).toThrow("LIMIT_EXCEEDED");
  });

  it("bounds normalized prose blocks across the whole package", () => {
    const prose = Array.from({ length: 501 }, () => "x").join("\n\n");
    expect(() => parseAgentContentPackage(contentPackage([
      {
        operationId: "chapter-one",
        command: {
          type: "chapter.createDraft",
          input: {
            story: { id: "story-1" },
            title: "One",
            slug: "one",
            bodyMarkdown: prose,
          },
        },
      },
      {
        operationId: "chapter-two",
        command: {
          type: "chapter.createDraft",
          input: {
            story: { id: "story-1" },
            title: "Two",
            slug: "two",
            bodyMarkdown: prose,
          },
        },
      },
    ]))).toThrow("LIMIT_EXCEEDED");
  });
});

describe("agent content package contract", () => {
  it("resolves compatible references and returns deterministic topological order", () => {
    const parsed = parseAgentContentPackage(contentPackage([
      {
        operationId: "z-taxonomy",
        clientRef: "tag-one",
        command: {
          type: "taxonomy.ensure",
          input: { kind: "trope", name: "Found family", slug: "found-family" },
        },
      },
      {
        operationId: "a-series",
        clientRef: "series-one",
        command: {
          type: "series.create",
          input: { title: "Series", slug: "series" },
        },
      },
      {
        operationId: "m-story",
        clientRef: "story-one",
        command: {
          type: "story.create",
          input: {
            title: "Story",
            slug: "story",
            synopsis: "Synopsis",
            series: { clientRef: "series-one" },
            tags: [{ clientRef: "tag-one" }],
            warnings: [],
          },
        },
      },
      {
        operationId: "y-chapter",
        dependsOn: ["z-taxonomy"],
        clientRef: "chapter-one",
        command: {
          type: "chapter.createDraft",
          input: {
            story: { clientRef: "story-one" },
            title: "Chapter one",
            slug: "chapter-one",
            bodyMarkdown: "Opening prose.",
          },
        },
      },
    ]));

    expect(parsed.operations.map((operation) => operation.operationId)).toEqual([
      "a-series", "z-taxonomy", "m-story", "y-chapter",
    ]);
    expect(parsed.operations.find((operation) => operation.operationId === "m-story")?.dependsOn)
      .toEqual(["a-series", "z-taxonomy"]);
    expect(parsed.operations.find((operation) => operation.operationId === "y-chapter")?.dependsOn)
      .toEqual(["m-story", "z-taxonomy"]);
  });

  it("rejects duplicate operation IDs and client refs", () => {
    expect(() => parseAgentContentPackage(contentPackage([
      storyCreate("same"), storyCreate("same"),
    ]))).toThrow("DUPLICATE_OPERATION_ID");
    expect(() => parseAgentContentPackage(contentPackage([
      storyCreate("story-one", "story"), storyCreate("story-two", "story"),
    ]))).toThrow("DUPLICATE_CLIENT_REF");
  });

  it("rejects multiple mutations of the same existing aggregate", () => {
    expect(() => parseAgentContentPackage(contentPackage([
      {
        operationId: "story-metadata",
        command: {
          type: "story.update",
          input: { target: { id: "story-1" }, expectedRevision: 2, title: "Changed" },
        },
      },
      {
        operationId: "story-relationships",
        command: {
          type: "story.setRelationships",
          input: {
            story: { id: "story-1" },
            expectedRevision: 2,
            series: null,
            tags: [],
            warnings: [],
          },
        },
      },
    ]))).toThrow("DUPLICATE_TARGET");

    expect(() => parseAgentContentPackage(contentPackage([
      {
        operationId: "chapter-content",
        command: {
          type: "chapter.updateContent",
          input: {
            target: { id: "chapter-1" },
            expectedRevision: 3,
            title: "Changed",
          },
        },
      },
      {
        operationId: "chapter-order",
        command: {
          type: "chapter.reorder",
          input: {
            story: { id: "story-1" },
            chapters: [{ chapter: { id: "chapter-1" }, expectedRevision: 3 }],
          },
        },
      },
    ]))).toThrow("DUPLICATE_TARGET");
  });

  it("rejects missing, self, and cyclic dependencies", () => {
    expect(() => parseAgentContentPackage(contentPackage([
      { ...storyCreate("story"), dependsOn: ["missing"] },
    ]))).toThrow("DEPENDENCY_NOT_FOUND");
    expect(() => parseAgentContentPackage(contentPackage([
      { ...storyCreate("story"), dependsOn: ["story"] },
    ]))).toThrow("SELF_DEPENDENCY");
    expect(() => parseAgentContentPackage(contentPackage([
      { ...storyCreate("story-a"), dependsOn: ["story-b"] },
      { ...storyCreate("story-b"), dependsOn: ["story-a"] },
    ]))).toThrow("DEPENDENCY_CYCLE");
  });

  it("rejects unresolved and resource-incompatible client references", () => {
    expect(() => parseAgentContentPackage(contentPackage([{
      operationId: "chapter",
      command: {
        type: "chapter.createDraft",
        input: {
          story: { clientRef: "missing-story" },
          title: "Chapter",
          slug: "chapter",
          bodyMarkdown: "Prose.",
        },
      },
    }]))).toThrow("INVALID_REFERENCE");

    expect(() => parseAgentContentPackage(contentPackage([
      {
        operationId: "series",
        clientRef: "wrong-type",
        command: { type: "series.create", input: { title: "Series", slug: "series" } },
      },
      {
        operationId: "chapter",
        command: {
          type: "chapter.createDraft",
          input: {
            story: { clientRef: "wrong-type" },
            title: "Chapter",
            slug: "chapter",
            bodyMarkdown: "Prose.",
          },
        },
      },
    ]))).toThrow("INCOMPATIBLE_REFERENCE");
  });

  it("enforces operation, dependency, relationship, and total reference bounds", () => {
    expect(() => parseAgentContentPackage(contentPackage(Array.from(
      { length: AGENT_WRITE_LIMITS.maxOperations + 1 },
      (_, index) => storyCreate(`story-${index}`),
    )))).toThrow("LIMIT_EXCEEDED");

    const dependencyOperations = Array.from(
      { length: AGENT_WRITE_LIMITS.maxDependenciesPerOperation + 1 },
      (_, index) => storyCreate(`dependency-${index}`),
    );
    expect(() => parseAgentContentPackage(contentPackage([
      ...dependencyOperations,
      {
        ...storyCreate("dependent"),
        dependsOn: dependencyOperations.map((operation) => operation.operationId),
      },
    ]))).toThrow("LIMIT_EXCEEDED");

    const excessiveRelationships = Array.from(
      { length: AGENT_WRITE_LIMITS.maxRelationships + 1 },
      (_, index) => ({ id: `tag-${index}` }),
    );
    expect(() => parseAgentContentPackage(contentPackage([{
      operationId: "relationships",
      command: {
        type: "story.setRelationships",
        input: {
          story: { id: "story-1" },
          expectedRevision: 1,
          series: null,
          tags: excessiveRelationships,
          warnings: [],
        },
      },
    }]))).toThrow("LIMIT_EXCEEDED");

    const manyReferences = Array.from({ length: 75 }, (_, index) => ({ id: `tag-${index}` }));
    const relationshipOperation = (operationId: string) => ({
      operationId,
      command: {
        type: "story.setRelationships",
        input: {
          story: { id: `story-${operationId}` },
          expectedRevision: 1,
          series: null,
          tags: manyReferences,
          warnings: [],
        },
      },
    });
    expect(() => parseAgentContentPackage(contentPackage([
      relationshipOperation("relationships-a"),
      relationshipOperation("relationships-b"),
    ]))).toThrow("LIMIT_EXCEEDED");
  });

  it("rejects duplicate relationship and chapter-order references", () => {
    expect(() => parseAgentContentPackage(contentPackage([{
      operationId: "relationships",
      command: {
        type: "story.setRelationships",
        input: {
          story: { id: "story-1" },
          expectedRevision: 1,
          series: null,
          tags: [{ id: "tag-1" }, { id: "tag-1" }],
          warnings: [],
        },
      },
    }]))).toThrow("INVALID_FIELD");
    expect(() => parseAgentContentPackage(contentPackage([{
      operationId: "reorder",
      command: {
        type: "chapter.reorder",
        input: {
          story: { id: "story-1" },
          chapters: [
            { chapter: { id: "chapter-1" }, expectedRevision: 2 },
            { chapter: { id: "chapter-1" }, expectedRevision: 2 },
          ],
        },
      },
    }]))).toThrow("INVALID_FIELD");
  });

  it("requires stable story and chapter targets for reordering", () => {
    expect(() => parseAgentContentPackage(contentPackage([
      storyCreate("story", "new-story"),
      {
        operationId: "reorder",
        command: {
          type: "chapter.reorder",
          input: {
            story: { clientRef: "new-story" },
            chapters: [{ chapter: { id: "chapter-1" }, expectedRevision: 1 }],
          },
        },
      },
    ]))).toThrow("INVALID_REFERENCE");
    expect(() => parseAgentContentPackage(contentPackage([{
      operationId: "reorder",
      command: {
        type: "chapter.reorder",
        input: {
          story: { id: "story-1" },
          chapters: [{ chapter: { id: "chapter-1" } }],
        },
      },
    }]))).toThrow("EXPECTED_REVISION_REQUIRED");
  });

  it("uses stable contract errors for malformed envelopes", () => {
    expect(() => parseAgentContentPackage({
      ...contentPackage([storyCreate("story")]),
      schemaVersion: 2,
    })).toThrowError(AgentWriteContractError);
    expect(() => parseAgentContentPackage({
      ...contentPackage([storyCreate("story")]),
      idempotencyKey: "retry-me",
    })).toThrow("INVALID_IDEMPOTENCY_KEY");
    expect(() => parseAgentContentPackage({
      ...contentPackage([storyCreate("story")]),
      mode: "publish",
    })).toThrow("INVALID_MODE");
    expect(() => parseAgentContentPackage({
      ...contentPackage([storyCreate("story")]),
      label: "   ",
    })).toThrow("INVALID_LABEL");
  });
});
