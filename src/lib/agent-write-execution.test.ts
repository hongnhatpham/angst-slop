import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GenericId } from "convex/values";
import { executeAgentEditorialCommand } from "../../convex/agentWriteDomain";
import {
  executeCommandForAuthor,
  executePackageForAuthor,
} from "../../convex/agentWrites";
import type { AgentWriteCommand } from "./agent-write";

type TestDoc = Record<string, unknown> & {
  _id: string;
  _creationTime: number;
};

type RuntimeRegisteredHandler = {
  _handler: (ctx: never, args: { request: unknown }) => unknown;
};

type TestIndexRange = {
  eq: (field: string, value: unknown) => TestIndexRange;
};

const AUTHOR_SUBJECT = "agent-write-test-author";
const DIRECT_AUTHOR_ID = "users:direct-author" as GenericId<"users">;
const previousAuthorSubject = process.env.ANGST_SLOP_AUTHOR_CLERK_USER_ID;

beforeAll(() => {
  process.env.ANGST_SLOP_AUTHOR_CLERK_USER_ID = AUTHOR_SUBJECT;
});

afterAll(() => {
  if (previousAuthorSubject === undefined) {
    delete process.env.ANGST_SLOP_AUTHOR_CLERK_USER_ID;
  } else {
    process.env.ANGST_SLOP_AUTHOR_CLERK_USER_ID = previousAuthorSubject;
  }
});

class MemoryConvex {
  private tables = new Map<string, TestDoc[]>();
  private counters = new Map<string, number>();
  readonly ctx: {
    db: Record<string, unknown>;
    auth: { getUserIdentity: () => Promise<Record<string, unknown>> };
  };

  constructor() {
    this.ctx = {
      auth: {
        getUserIdentity: async () => ({
          subject: AUTHOR_SUBJECT,
          issuer: "https://test.invalid",
          tokenIdentifier: `https://test.invalid|${AUTHOR_SUBJECT}`,
          email: "author@example.test",
          name: "Test Author",
        }),
      },
      db: {
        normalizeId: (table: string, id: string) =>
          typeof id === "string" && id.startsWith(`${table}:`) ? id : null,
        get: async (id: string) => this.find(id),
        insert: async (table: string, value: Record<string, unknown>) => {
          const next = (this.counters.get(table) ?? 0) + 1;
          this.counters.set(table, next);
          const id = `${table}:${next}`;
          this.rows(table).push({
            ...structuredClone(value),
            _id: id,
            _creationTime: Date.now(),
          });
          return id;
        },
        patch: async (id: string, patch: Record<string, unknown>) => {
          const doc = this.findMutable(id);
          if (!doc) throw new Error(`missing test record ${id}`);
          for (const [key, value] of Object.entries(structuredClone(patch))) {
            if (value === undefined) delete doc[key];
            else doc[key] = value;
          }
        },
        delete: async (id: string) => {
          for (const rows of this.tables.values()) {
            const index = rows.findIndex((doc) => doc._id === id);
            if (index >= 0) {
              rows.splice(index, 1);
              return;
            }
          }
          throw new Error(`missing test record ${id}`);
        },
        query: (table: string) => ({
          withIndex: (
            index: string,
            build: (range: { eq: (field: string, value: unknown) => unknown }) => unknown,
          ) => this.indexedQuery(table, index, build),
        }),
      },
    };
  }

  async seed(table: string, value: Record<string, unknown>) {
    return await (this.ctx.db.insert as (
      table: string,
      value: Record<string, unknown>,
    ) => Promise<string>)(table, value);
  }

  docs(table: string) {
    return structuredClone(this.rows(table));
  }

  doc(table: string, id: string) {
    return this.docs(table).find((item) => item._id === id);
  }

  async invoke(handler: unknown, request: unknown) {
    const tablesBefore = structuredClone([...this.tables.entries()]);
    const countersBefore = structuredClone([...this.counters.entries()]);
    try {
      return await (handler as RuntimeRegisteredHandler)._handler(
        this.ctx as never,
        { request },
      );
    } catch (error) {
      this.tables = new Map(tablesBefore);
      this.counters = new Map(countersBefore);
      throw error;
    }
  }

  private rows(table: string) {
    let rows = this.tables.get(table);
    if (!rows) {
      rows = [];
      this.tables.set(table, rows);
    }
    return rows;
  }

  private findMutable(id: string) {
    for (const rows of this.tables.values()) {
      const found = rows.find((doc) => doc._id === id);
      if (found) return found;
    }
    return undefined;
  }

  private find(id: string) {
    const found = this.findMutable(id);
    return found ? structuredClone(found) : null;
  }

  private indexedQuery(
    table: string,
    index: string,
    build: (range: TestIndexRange) => unknown,
  ) {
    const filters: Array<[string, unknown]> = [];
    const range: TestIndexRange = {
      eq: (field: string, value: unknown) => {
        filters.push([field, value]);
        return range;
      },
    };
    build(range);
    const matches = () => {
      const rows = this.rows(table)
        .filter((doc) => filters.every(([field, value]) => doc[field] === value));
      if (index.endsWith("_order")) {
        rows.sort((left, right) =>
          Number(left.sortOrder ?? 0) - Number(right.sortOrder ?? 0)
          || left._creationTime - right._creationTime);
      }
      return structuredClone(rows);
    };
    return {
      collect: async () => matches(),
      take: async (limit: number) => matches().slice(0, limit),
      first: async () => matches()[0] ?? null,
      unique: async () => {
        const rows = matches();
        if (rows.length > 1) throw new Error("test unique query matched multiple records");
        return rows[0] ?? null;
      },
    };
  }
}

const actor = { authorId: DIRECT_AUTHOR_ID };

async function execute(memory: MemoryConvex, command: AgentWriteCommand) {
  return await executeAgentEditorialCommand(memory.ctx as never, actor, command);
}

async function seedStory(memory: MemoryConvex, overrides: Record<string, unknown> = {}) {
  return await memory.seed("stories", {
    authorId: DIRECT_AUTHOR_ID,
    title: "A Story",
    slug: "a-story",
    synopsis: "A synopsis.",
    status: "draft",
    featured: false,
    tagIds: [],
    warningTagIds: [],
    sortOrder: 1,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  });
}

async function seedAuthor(memory: MemoryConvex) {
  return await memory.seed("users", {
    clerkUserId: AUTHOR_SUBJECT,
    email: "author@example.test",
    role: "author",
    createdAt: 1,
    updatedAt: 1,
  });
}

describe("agent write domain behavior", () => {
  it("keeps all editorial creates draft-safe", async () => {
    const memory = new MemoryConvex();
    const series = await execute(memory, {
      type: "series.create",
      input: { title: "A Series", slug: "a-series" },
    });
    const story = await execute(memory, {
      type: "story.create",
      input: { title: "A Story", slug: "a-story", synopsis: "Synopsis." },
    });
    const chapter = await execute(memory, {
      type: "chapter.createDraft",
      input: {
        story: { id: String(story.produced!.id) },
        title: "Chapter One",
        slug: "chapter-one",
        bodyMarkdown: "Draft prose.",
      },
    });

    expect(memory.doc("series", String(series.produced!.id))).toMatchObject({
      status: "draft",
      revision: 1,
    });
    expect(memory.doc("stories", String(story.produced!.id))).toMatchObject({
      status: "draft",
      featured: false,
      revision: 1,
    });
    expect(memory.doc("chapters", String(chapter.produced!.id))).toMatchObject({
      status: "draft",
      revision: 1,
    });
    expect(memory.doc("chapters", String(chapter.produced!.id))).not.toHaveProperty("publishedAt");
  });

  it("requires exact revisions before changing an aggregate", async () => {
    const memory = new MemoryConvex();
    const storyId = await seedStory(memory, { revision: 4 });

    await expect(execute(memory, {
      type: "story.update",
      input: { target: { id: storyId }, expectedRevision: 3, title: "Wrong" },
    })).rejects.toThrow("REVISION_CONFLICT");
    expect(memory.doc("stories", storyId)).toMatchObject({ title: "A Story", revision: 4 });

    await execute(memory, {
      type: "story.update",
      input: { target: { id: storyId }, expectedRevision: 4, title: "Right" },
    });
    expect(memory.doc("stories", storyId)).toMatchObject({ title: "Right", revision: 5 });
  });

  it("ensures taxonomy only when the existing slug has the same kind", async () => {
    const memory = new MemoryConvex();
    const tagId = await memory.seed("tags", {
      authorId: DIRECT_AUTHOR_ID,
      kind: "genre",
      name: "Gothic",
      slug: "gothic",
      revision: 2,
      createdAt: 1,
      updatedAt: 1,
    });

    const ensured = await execute(memory, {
      type: "taxonomy.ensure",
      input: { kind: "genre", name: "Gothic", slug: "gothic" },
    });
    expect(ensured.result).toMatchObject({ id: tagId, revision: 2, created: false, changed: false });
    expect(memory.docs("tags")).toHaveLength(1);

    await expect(execute(memory, {
      type: "taxonomy.ensure",
      input: { kind: "warning", name: "Gothic", slug: "gothic" },
    })).rejects.toThrow("TAXONOMY_KIND_CONFLICT");
    expect(memory.docs("tags")).toHaveLength(1);
  });

  it("enforces taxonomy kinds on story relationships", async () => {
    const memory = new MemoryConvex();
    const storyId = await seedStory(memory);
    const genreId = await memory.seed("tags", {
      authorId: DIRECT_AUTHOR_ID,
      kind: "genre",
      name: "Gothic",
      slug: "gothic",
      revision: 1,
    });
    const warningId = await memory.seed("tags", {
      authorId: DIRECT_AUTHOR_ID,
      kind: "warning",
      name: "Violence",
      slug: "violence",
      revision: 1,
    });

    await expect(execute(memory, {
      type: "story.setRelationships",
      input: {
        story: { id: storyId },
        expectedRevision: 1,
        series: null,
        tags: [{ id: warningId }],
        warnings: [],
      },
    })).rejects.toThrow("TAXONOMY_KIND_MISMATCH");
    await expect(execute(memory, {
      type: "story.setRelationships",
      input: {
        story: { id: storyId },
        expectedRevision: 1,
        series: null,
        tags: [],
        warnings: [{ id: genreId }],
      },
    })).rejects.toThrow("TAXONOMY_KIND_MISMATCH");

    await execute(memory, {
      type: "story.setRelationships",
      input: {
        story: { id: storyId },
        expectedRevision: 1,
        series: null,
        tags: [{ id: genreId }],
        warnings: [{ id: warningId }],
      },
    });
    expect(memory.doc("stories", storyId)).toMatchObject({
      tagIds: [genreId],
      warningTagIds: [warningId],
      revision: 2,
    });
    expect(memory.docs("storyTags").map((row) => row.tagKind)).toEqual(["genre", "warning"]);
  });

  it("updates published chapter prose without changing publication state", async () => {
    const memory = new MemoryConvex();
    const storyId = await seedStory(memory, { status: "ongoing" });
    const chapterId = await memory.seed("chapters", {
      storyId,
      authorId: DIRECT_AUTHOR_ID,
      title: "Published Chapter",
      slug: "published-chapter",
      status: "published",
      scheduledFor: 1_700_000_000_000,
      publishedAt: 1_700_000_100_000,
      sortOrder: 1,
      wordCount: 2,
      revision: 4,
      createdAt: 1,
      updatedAt: 1,
    });
    await memory.seed("chapterBlocks", {
      chapterId,
      storyId,
      sortOrder: 1,
      kind: "paragraph",
      text: "Old prose.",
      spans: [{ text: "Old prose." }],
      createdAt: 1,
      updatedAt: 1,
    });

    const completion = await execute(memory, {
      type: "chapter.updateContent",
      input: {
        target: { id: chapterId },
        expectedRevision: 4,
        bodyMarkdown: "Changed **prose**.",
      },
    });

    expect(memory.doc("chapters", chapterId)).toMatchObject({
      status: "published",
      scheduledFor: 1_700_000_000_000,
      publishedAt: 1_700_000_100_000,
      wordCount: 2,
      revision: 5,
    });
    expect(memory.docs("chapterBlocks")).toMatchObject([{
      chapterId,
      text: "Changed prose.",
      spans: [{ text: "Changed " }, { text: "prose", marks: ["bold"] }, { text: "." }],
    }]);
    expect(completion.recoveryRecords).toEqual([{
      resource: "chapter",
      id: chapterId,
      created: false,
      before: {
        doc: {
          storyId,
          authorId: DIRECT_AUTHOR_ID,
          title: "Published Chapter",
          slug: "published-chapter",
          status: "published",
          scheduledFor: 1_700_000_000_000,
          publishedAt: 1_700_000_100_000,
          sortOrder: 1,
          wordCount: 2,
          revision: 4,
          createdAt: 1,
          updatedAt: 1,
        },
        blocks: [{
          chapterId,
          storyId,
          sortOrder: 1,
          kind: "paragraph",
          text: "Old prose.",
          spans: [{ text: "Old prose." }],
          createdAt: 1,
          updatedAt: 1,
        }],
      },
    }]);
  });

  it("requires a complete, revision-matched reorder and increments changed chapters once", async () => {
    const memory = new MemoryConvex();
    const storyId = await seedStory(memory);
    const first = await memory.seed("chapters", {
      storyId, authorId: DIRECT_AUTHOR_ID, title: "One", slug: "one", status: "draft",
      sortOrder: 1, revision: 1,
    });
    const second = await memory.seed("chapters", {
      storyId, authorId: DIRECT_AUTHOR_ID, title: "Two", slug: "two", status: "draft",
      sortOrder: 2, revision: 5,
    });
    const third = await memory.seed("chapters", {
      storyId, authorId: DIRECT_AUTHOR_ID, title: "Three", slug: "three", status: "draft",
      sortOrder: 3, revision: 9,
    });

    await expect(execute(memory, {
      type: "chapter.reorder",
      input: { story: { id: storyId }, chapters: [{ chapter: { id: first }, expectedRevision: 1 }] },
    })).rejects.toThrow("ORDER_MISMATCH");
    await expect(execute(memory, {
      type: "chapter.reorder",
      input: {
        story: { id: storyId },
        chapters: [
          { chapter: { id: third }, expectedRevision: 8 },
          { chapter: { id: second }, expectedRevision: 5 },
          { chapter: { id: first }, expectedRevision: 1 },
        ],
      },
    })).rejects.toThrow("REVISION_CONFLICT");

    const completion = await execute(memory, {
      type: "chapter.reorder",
      input: {
        story: { id: storyId },
        chapters: [
          { chapter: { id: third }, expectedRevision: 9 },
          { chapter: { id: second }, expectedRevision: 5 },
          { chapter: { id: first }, expectedRevision: 1 },
        ],
      },
    });
    expect(completion.affectedRecords).toHaveLength(2);
    expect(memory.doc("chapters", third)).toMatchObject({ sortOrder: 1, revision: 10 });
    expect(memory.doc("chapters", second)).toMatchObject({ sortOrder: 2, revision: 5 });
    expect(memory.doc("chapters", first)).toMatchObject({ sortOrder: 3, revision: 2 });
  });
});

describe("registered agent write mutations", () => {
  it("creates taxonomy, story, and chapter atomically through package client refs", async () => {
    const memory = new MemoryConvex();
    const response = await memory.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Create a complete draft",
      idempotencyKey: "86cb59ef-d6d2-4cc6-a92e-1d4832cae390",
      mode: "execute",
      operations: [
        {
          operationId: "genre",
          clientRef: "genre",
          command: {
            type: "taxonomy.ensure",
            input: { kind: "genre", name: "Gothic", slug: "gothic" },
          },
        },
        {
          operationId: "story",
          clientRef: "story",
          command: {
            type: "story.create",
            input: {
              title: "The House",
              slug: "the-house",
              synopsis: "A haunted house.",
              tags: [{ clientRef: "genre" }],
            },
          },
        },
        {
          operationId: "chapter",
          clientRef: "chapter",
          command: {
            type: "chapter.createDraft",
            input: {
              story: { clientRef: "story" },
              title: "Arrival",
              slug: "arrival",
              bodyMarkdown: "The door opened.",
            },
          },
        },
      ],
    }) as { replayed: boolean; result: { clientRefs: Record<string, { id: string }> } };

    expect(response.replayed).toBe(false);
    expect(Object.keys(response.result.clientRefs)).toEqual(["genre", "story", "chapter"]);
    expect(memory.docs("tags")).toMatchObject([{ kind: "genre", slug: "gothic", revision: 1 }]);
    expect(memory.docs("stories")).toMatchObject([{
      status: "draft",
      tagIds: [response.result.clientRefs.genre.id],
      revision: 1,
    }]);
    expect(memory.docs("chapters")).toMatchObject([{
      status: "draft",
      storyId: response.result.clientRefs.story.id,
      revision: 1,
    }]);
    expect(memory.docs("agentTasks")).toHaveLength(1);
  });

  it("replays an identical task once and rejects conflicting key reuse", async () => {
    const memory = new MemoryConvex();
    const authorId = await seedAuthor(memory);
    const storyId = await memory.seed("stories", {
      authorId,
      title: "Before",
      slug: "before",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    const request = {
      schemaVersion: 1,
      label: "Rename the story",
      idempotencyKey: "0a57c815-486c-45b4-9e70-7dc064ac5cd9",
      command: {
        type: "story.update",
        input: { target: { id: storyId }, expectedRevision: 1, title: "After" },
      },
    };

    const first = await memory.invoke(executeCommandForAuthor, request) as {
      agentTaskId: string;
      replayed: boolean;
    };
    const replay = await memory.invoke(executeCommandForAuthor, request) as typeof first;
    expect(first.replayed).toBe(false);
    expect(replay).toEqual({ ...first, replayed: true });
    expect(memory.doc("stories", storyId)).toMatchObject({ title: "After", revision: 2 });
    expect(memory.docs("agentTasks")).toHaveLength(1);

    await expect(memory.invoke(executeCommandForAuthor, {
      ...request,
      command: {
        ...request.command,
        input: { ...request.command.input, title: "Different" },
      },
    })).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    expect(memory.doc("stories", storyId)).toMatchObject({ title: "After", revision: 2 });
    expect(memory.docs("agentTasks")).toHaveLength(1);
  });

  it("preflights the whole package before creating content or a task", async () => {
    const memory = new MemoryConvex();
    await seedAuthor(memory);
    const contentBefore = {
      tags: memory.docs("tags"),
      stories: memory.docs("stories"),
      chapters: memory.docs("chapters"),
      tasks: memory.docs("agentTasks"),
    };

    await expect(memory.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Fail before writes",
      idempotencyKey: "f1aa64f9-10b1-4e46-b868-47d95422c646",
      mode: "execute",
      operations: [
        {
          operationId: "genre",
          clientRef: "genre",
          command: {
            type: "taxonomy.create",
            input: { kind: "genre", name: "Would Write", slug: "would-write" },
          },
        },
        {
          operationId: "story",
          command: {
            type: "story.create",
            input: {
              title: "Blocked Story",
              slug: "blocked-story",
              synopsis: "Should never be inserted.",
              tags: [{ id: "tags:999" }],
            },
          },
        },
      ],
    })).rejects.toThrow("RESOURCE_NOT_FOUND");

    expect({
      tags: memory.docs("tags"),
      stories: memory.docs("stories"),
      chapters: memory.docs("chapters"),
      tasks: memory.docs("agentTasks"),
    }).toEqual(contentBefore);
  });

  it("rejects another author's same-kind taxonomy before the package writes", async () => {
    const memory = new MemoryConvex();
    await seedAuthor(memory);
    const foreignTagId = await memory.seed("tags", {
      authorId: "users:another-author",
      kind: "genre",
      name: "Gothic",
      slug: "gothic",
      revision: 1,
    });

    await expect(memory.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Do not capture another author's taxonomy",
      idempotencyKey: "de94cb36-a93d-43aa-b2e7-a279e5bd8289",
      mode: "execute",
      operations: [{
        operationId: "taxonomy",
        command: {
          type: "taxonomy.ensure",
          input: { kind: "genre", name: "Gothic", slug: "gothic" },
        },
      }],
    })).rejects.toThrow("RESOURCE_NOT_FOUND");

    expect(memory.docs("tags")).toEqual([expect.objectContaining({
      _id: foreignTagId,
      authorId: "users:another-author",
      revision: 1,
    })]);
    expect(memory.docs("agentTasks")).toHaveLength(0);
  });

  it("preflights changed chapter slugs and complete reorder membership", async () => {
    const slugMemory = new MemoryConvex();
    const slugAuthorId = await seedAuthor(slugMemory);
    const slugStoryId = await slugMemory.seed("stories", {
      authorId: slugAuthorId,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    const firstChapterId = await slugMemory.seed("chapters", {
      storyId: slugStoryId,
      authorId: slugAuthorId,
      title: "First",
      slug: "first",
      status: "draft",
      sortOrder: 1,
      revision: 1,
    });
    const secondChapterId = await slugMemory.seed("chapters", {
      storyId: slugStoryId,
      authorId: slugAuthorId,
      title: "Second",
      slug: "second",
      status: "draft",
      sortOrder: 2,
      revision: 1,
    });

    await expect(slugMemory.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Conflicting chapter slug",
      idempotencyKey: "afdaabfe-f5fb-4257-9dfb-d5bfe8e43cbf",
      mode: "execute",
      operations: [{
        operationId: "chapter",
        command: {
          type: "chapter.updateContent",
          input: {
            target: { id: firstChapterId },
            expectedRevision: 1,
            slug: "second",
          },
        },
      }],
    })).rejects.toThrow("SLUG_CONFLICT");
    expect(slugMemory.doc("chapters", firstChapterId)).toMatchObject({
      slug: "first",
      revision: 1,
    });
    expect(slugMemory.docs("agentTasks")).toHaveLength(0);

    await expect(slugMemory.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Incomplete reorder",
      idempotencyKey: "2fa03b74-1f9b-4810-9ccb-b03cb342d179",
      mode: "execute",
      operations: [{
        operationId: "reorder",
        command: {
          type: "chapter.reorder",
          input: {
            story: { id: slugStoryId },
            chapters: [{ chapter: { id: secondChapterId }, expectedRevision: 1 }],
          },
        },
      }],
    })).rejects.toThrow("ORDER_MISMATCH");
    expect(slugMemory.docs("chapters")).toMatchObject([
      { _id: firstChapterId, sortOrder: 1, revision: 1 },
      { _id: secondChapterId, sortOrder: 2, revision: 1 },
    ]);
    expect(slugMemory.docs("agentTasks")).toHaveLength(0);
  });

  it("rejects create-update and update-update projected slug collisions", async () => {
    const createUpdate = new MemoryConvex();
    const firstAuthorId = await seedAuthor(createUpdate);
    const existingId = await createUpdate.seed("stories", {
      authorId: firstAuthorId,
      title: "Existing",
      slug: "existing",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    await expect(createUpdate.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Create and update collision",
      idempotencyKey: "9f2eb527-1356-4d23-90d3-48bf5de7973d",
      mode: "execute",
      operations: [
        {
          operationId: "create",
          command: {
            type: "story.create",
            input: { title: "Created", slug: "shared", synopsis: "Synopsis." },
          },
        },
        {
          operationId: "update",
          command: {
            type: "story.update",
            input: { target: { id: existingId }, expectedRevision: 1, slug: "shared" },
          },
        },
      ],
    })).rejects.toThrow("SLUG_CONFLICT");
    expect(createUpdate.docs("stories")).toHaveLength(1);
    expect(createUpdate.docs("agentTasks")).toHaveLength(0);

    const updateUpdate = new MemoryConvex();
    const secondAuthorId = await seedAuthor(updateUpdate);
    const storyIds = [];
    for (const [title, slug] of [["First", "first"], ["Second", "second"]]) {
      storyIds.push(await updateUpdate.seed("stories", {
        authorId: secondAuthorId,
        title,
        slug,
        synopsis: "Synopsis.",
        status: "draft",
        featured: false,
        tagIds: [],
        warningTagIds: [],
        sortOrder: storyIds.length + 1,
        revision: 1,
      }));
    }
    await expect(updateUpdate.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Two updates collide",
      idempotencyKey: "64ec71e9-bd70-42bf-81fe-fd70367f69fe",
      mode: "execute",
      operations: storyIds.map((id, index) => ({
        operationId: `update-${index}`,
        command: {
          type: "story.update",
          input: { target: { id }, expectedRevision: 1, slug: "shared" },
        },
      })),
    })).rejects.toThrow("SLUG_CONFLICT");
    expect(updateUpdate.docs("stories").map((story) => story.slug)).toEqual(["first", "second"]);
    expect(updateUpdate.docs("agentTasks")).toHaveLength(0);
  });

  it("bounds normalized prose blocks across the entire package", async () => {
    const memory = new MemoryConvex();
    const authorId = await seedAuthor(memory);
    const storyId = await memory.seed("stories", {
      authorId,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    const bodyMarkdown = Array.from({ length: 501 }, (_, index) => `Block ${index}`).join("\n\n");

    await expect(memory.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Too many package blocks",
      idempotencyKey: "4ff35c85-305e-4d8f-810d-2367391c6239",
      mode: "execute",
      operations: ["one", "two"].map((slug) => ({
        operationId: slug,
        command: {
          type: "chapter.createDraft",
          input: {
            story: { id: storyId },
            title: slug,
            slug,
            bodyMarkdown,
          },
        },
      })),
    })).rejects.toThrow("LIMIT_EXCEEDED: package contains too many normalized prose blocks");
    expect(memory.docs("chapters")).toHaveLength(0);
    expect(memory.docs("agentTasks")).toHaveLength(0);
  });

  it("returns stable bounds for existing relationships, prose blocks, and chapters", async () => {
    const relationships = new MemoryConvex();
    const relationshipAuthorId = await seedAuthor(relationships);
    const relationshipStoryId = await relationships.seed("stories", {
      authorId: relationshipAuthorId,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: ["tags:old"],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    for (let index = 0; index < 101; index += 1) {
      await relationships.seed("storyTags", {
        storyId: relationshipStoryId,
        tagId: `tags:${index + 1}`,
        tagKind: "genre",
      });
    }
    await expect(relationships.invoke(executeCommandForAuthor, {
      schemaVersion: 1,
      label: "Bound relationships",
      idempotencyKey: "6b53eaca-c52a-4c01-930f-f730d851f9e3",
      command: {
        type: "story.setRelationships",
        input: {
          story: { id: relationshipStoryId },
          expectedRevision: 1,
          series: null,
          tags: [],
          warnings: [],
        },
      },
    })).rejects.toThrow("RELATIONSHIP_LIMIT_EXCEEDED");
    expect(relationships.doc("stories", relationshipStoryId)).toMatchObject({ revision: 1 });
    expect(relationships.docs("agentTasks")).toHaveLength(0);

    const prose = new MemoryConvex();
    const proseAuthorId = await seedAuthor(prose);
    const proseStoryId = await prose.seed("stories", {
      authorId: proseAuthorId,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    const proseChapterId = await prose.seed("chapters", {
      storyId: proseStoryId,
      authorId: proseAuthorId,
      title: "Chapter",
      slug: "chapter",
      status: "draft",
      sortOrder: 1,
      revision: 1,
    });
    for (let index = 0; index < 1_001; index += 1) {
      await prose.seed("chapterBlocks", {
        chapterId: proseChapterId,
        storyId: proseStoryId,
        sortOrder: index + 1,
        kind: "paragraph",
        text: `Block ${index}`,
      });
    }
    await expect(prose.invoke(executeCommandForAuthor, {
      schemaVersion: 1,
      label: "Bound prose",
      idempotencyKey: "032519a3-d112-4336-bcd4-fbf9c75bf10d",
      command: {
        type: "chapter.updateContent",
        input: { target: { id: proseChapterId }, expectedRevision: 1, title: "Changed" },
      },
    })).rejects.toThrow("CHAPTER_PROSE_LIMIT_EXCEEDED");
    expect(prose.doc("chapters", proseChapterId)).toMatchObject({ title: "Chapter", revision: 1 });
    expect(prose.docs("agentTasks")).toHaveLength(0);

    const chapters = new MemoryConvex();
    const chapterAuthorId = await seedAuthor(chapters);
    const chapterStoryId = await chapters.seed("stories", {
      authorId: chapterAuthorId,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    for (let index = 0; index < 101; index += 1) {
      await chapters.seed("chapters", {
        storyId: chapterStoryId,
        authorId: chapterAuthorId,
        title: `Chapter ${index}`,
        slug: `chapter-${index}`,
        status: "draft",
        sortOrder: index + 1,
        revision: 1,
      });
    }
    await expect(chapters.invoke(executeCommandForAuthor, {
      schemaVersion: 1,
      label: "Bound chapters",
      idempotencyKey: "3f4353f1-a27d-4449-a4bd-02395715aecb",
      command: {
        type: "chapter.createDraft",
        input: {
          story: { id: chapterStoryId },
          title: "One More",
          slug: "one-more",
          bodyMarkdown: "Prose.",
        },
      },
    })).rejects.toThrow("CHAPTER_LIMIT_EXCEEDED");
    expect(chapters.docs("chapters")).toHaveLength(101);
    expect(chapters.docs("agentTasks")).toHaveLength(0);
  });

  it("preflights oversized existing relations and blocks before an earlier package operation writes", async () => {
    const relationships = new MemoryConvex();
    const relationshipAuthorId = await seedAuthor(relationships);
    const relationshipStoryId = await relationships.seed("stories", {
      authorId: relationshipAuthorId,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: ["tags:old"],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    for (let index = 0; index < 101; index += 1) {
      await relationships.seed("storyTags", {
        storyId: relationshipStoryId,
        tagId: `tags:${index + 1}`,
        tagKind: "genre",
      });
    }
    await expect(relationships.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Preflight relations before writes",
      idempotencyKey: "106673db-0709-4ed7-9fa2-00452744c450",
      mode: "execute",
      operations: [
        {
          operationId: "a-create",
          command: {
            type: "taxonomy.create",
            input: {
              kind: "genre",
              name: "Must Not Write",
              slug: "must-not-write",
            },
          },
        },
        {
          operationId: "z-relations",
          command: {
            type: "story.setRelationships",
            input: {
              story: { id: relationshipStoryId },
              expectedRevision: 1,
              series: null,
              tags: [],
              warnings: [],
            },
          },
        },
      ],
    })).rejects.toThrow("RELATIONSHIP_LIMIT_EXCEEDED");
    expect(relationships.docs("tags")).toHaveLength(0);
    expect(relationships.doc("stories", relationshipStoryId)).toMatchObject({ revision: 1 });
    expect(relationships.docs("agentTasks")).toHaveLength(0);

    const prose = new MemoryConvex();
    const proseAuthorId = await seedAuthor(prose);
    const proseStoryId = await prose.seed("stories", {
      authorId: proseAuthorId,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    const proseChapterId = await prose.seed("chapters", {
      storyId: proseStoryId,
      authorId: proseAuthorId,
      title: "Chapter",
      slug: "chapter",
      status: "draft",
      sortOrder: 1,
      revision: 1,
    });
    for (let index = 0; index < 1_001; index += 1) {
      await prose.seed("chapterBlocks", {
        chapterId: proseChapterId,
        storyId: proseStoryId,
        sortOrder: index + 1,
        kind: "paragraph",
        text: `Block ${index}`,
      });
    }
    await expect(prose.invoke(executePackageForAuthor, {
      schemaVersion: 1,
      label: "Preflight blocks before writes",
      idempotencyKey: "a9889c48-f3df-43e2-8e8c-556f19eb8087",
      mode: "execute",
      operations: [
        {
          operationId: "a-create",
          command: {
            type: "taxonomy.create",
            input: {
              kind: "genre",
              name: "Must Not Write",
              slug: "must-not-write",
            },
          },
        },
        {
          operationId: "z-chapter",
          command: {
            type: "chapter.updateContent",
            input: {
              target: { id: proseChapterId },
              expectedRevision: 1,
              title: "Must Not Change",
            },
          },
        },
      ],
    })).rejects.toThrow("CHAPTER_PROSE_LIMIT_EXCEEDED");
    expect(prose.docs("tags")).toHaveLength(0);
    expect(prose.doc("chapters", proseChapterId)).toMatchObject({
      title: "Chapter",
      revision: 1,
    });
    expect(prose.docs("agentTasks")).toHaveLength(0);
  });
});
