import { describe, expect, it } from "vitest";
import { projectAgentRead } from "../../convex/agentReadDomain";

type TestDoc = Record<string, unknown> & { _id: string; _creationTime: number };

const documents: Record<string, TestDoc[]> = {
  tags: [{
    _id: "tag-1", _creationTime: 1, revision: 2, kind: "genre", name: "Gothic",
    slug: "gothic", description: "Dark houses", createdAt: 1, updatedAt: 2,
  }],
  series: [{
    _id: "series-1", _creationTime: 1, revision: 3, title: "Letters", slug: "letters",
    description: "A sequence", status: "draft", createdAt: 1, updatedAt: 2,
  }],
  stories: [{
    _id: "story-1", _creationTime: 1, revision: 4, seriesId: "series-1",
    title: "Salt in the Walls", slug: "salt-in-the-walls", synopsis: "A letter arrives.",
    status: "ongoing", featured: false, tagIds: ["tag-1"], warningTagIds: [],
    createdAt: 1, updatedAt: 3,
  }],
  chapters: [{
    _id: "chapter-1", _creationTime: 1, revision: 5, storyId: "story-1", title: "The Letter",
    slug: "the-letter", summary: "Opening", status: "published", sortOrder: 1,
    wordCount: 4, publishedAt: 4, createdAt: 1, updatedAt: 4,
  }],
  chapterBlocks: [
    {
      _id: "block-1", _creationTime: 1, chapterId: "chapter-1", storyId: "story-1",
      kind: "paragraph", sortOrder: 1, text: "The letter waited.",
      spans: [{ text: "The letter", marks: ["italic"] }, { text: " waited." }],
      createdAt: 1, updatedAt: 1,
    },
    {
      _id: "block-2", _creationTime: 1, chapterId: "chapter-1", storyId: "story-1",
      kind: "sceneBreak", sortOrder: 2, createdAt: 1, updatedAt: 1,
    },
  ],
};

function testContext() {
  const db = {
    normalizeId(table: string, id: string) {
      return documents[table]?.some((document) => document._id === id) ? id : null;
    },
    async get(id: string) {
      return Object.values(documents).flat().find((document) => document._id === id) ?? null;
    },
    query(table: string) {
      let filter: ((document: TestDoc) => boolean) | undefined;
      const query = {
        withIndex(_index: string, build: (builder: { eq: (field: string, value: unknown) => unknown }) => unknown) {
          const builder = {
            eq(field: string, value: unknown) {
              filter = (document: TestDoc) => document[field] === value;
              return builder;
            },
          };
          build(builder);
          return query;
        },
        async take(limit: number) {
          return (documents[table] ?? []).filter((document) => !filter || filter(document)).slice(0, limit);
        },
      };
      return query;
    },
  };
  return { db } as unknown as Parameters<typeof projectAgentRead>[0];
}

describe("shared agent read projection", () => {
  it("returns exact story relationships and aggregate revisions", async () => {
    const result = await projectAgentRead(testContext(), {
      resource: "stories",
      id: "story-1",
    }) as { item: Record<string, unknown> };
    expect(result.item).toMatchObject({
      id: "story-1",
      revision: 4,
      seriesId: "series-1",
      tagIds: ["tag-1"],
      warningTagIds: [],
      chapterIds: ["chapter-1"],
      status: "ongoing",
    });
  });

  it("renders chapter blocks as bounded Markdown only on detail", async () => {
    const detail = await projectAgentRead(testContext(), {
      resource: "chapters",
      id: "chapter-1",
    }) as { item: Record<string, unknown> };
    expect(detail.item).toMatchObject({
      id: "chapter-1",
      revision: 5,
      storyId: "story-1",
      bodyMarkdown: "*The letter* waited\\.\n\n---",
    });

    const list = await projectAgentRead(testContext(), {
      resource: "chapters",
      search: "letter",
      limit: 10,
      cursor: 0,
    }) as { items: Record<string, unknown>[]; page: Record<string, unknown> };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).not.toHaveProperty("bodyMarkdown");
    expect(list.page).toMatchObject({ count: 1, hasMore: false });
  });
});
