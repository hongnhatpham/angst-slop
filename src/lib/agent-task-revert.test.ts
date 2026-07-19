import { describe, expect, it } from "vitest";
import type { GenericId } from "convex/values";
import {
  revertLatestAgentTask,
  type AgentTaskRevertRequester,
} from "../../convex/agentTaskRevert";

type TestDoc = Record<string, unknown> & { _id: string; _creationTime: number };
type Range = { eq: (field: string, value: unknown) => Range };

const AUTHOR_ID = "users:1" as GenericId<"users">;
const REQUESTER: AgentTaskRevertRequester = {
  authorId: AUTHOR_ID,
  source: "delegated",
  agentSessionId: "agentSessions:1" as GenericId<"agentSessions">,
};

class MemoryConvex {
  private tables = new Map<string, TestDoc[]>();
  private counters = new Map<string, number>();
  writes = 0;

  readonly ctx = {
    db: {
      normalizeId: (table: string, id: string) =>
        typeof id === "string" && id.startsWith(`${table}:`) ? id : null,
      get: async (id: string) => this.find(id),
      insert: async (table: string, value: Record<string, unknown>) => {
        this.writes += 1;
        const next = (this.counters.get(table) ?? 0) + 1;
        this.counters.set(table, next);
        const id = `${table}:${next}`;
        this.rows(table).push({
          ...structuredClone(value),
          _id: id,
          _creationTime: next,
        });
        return id;
      },
      patch: async (id: string, patch: Record<string, unknown>) => {
        this.writes += 1;
        const doc = this.findMutable(id);
        if (!doc) throw new Error(`missing test record ${id}`);
        for (const [key, value] of Object.entries(structuredClone(patch))) {
          if (value === undefined) delete doc[key];
          else doc[key] = value;
        }
      },
      delete: async (id: string) => {
        this.writes += 1;
        for (const rows of this.tables.values()) {
          const index = rows.findIndex((row) => row._id === id);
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
          build: (range: Range) => unknown,
        ) => this.indexedQuery(table, index, build),
      }),
    },
  };

  async seed(table: string, value: Record<string, unknown>) {
    return await this.ctx.db.insert(table, value);
  }

  docs(table: string) {
    return structuredClone(this.rows(table));
  }

  doc(table: string, id: string) {
    return this.docs(table).find((row) => row._id === id);
  }

  snapshot() {
    return structuredClone(
      [...this.tables.entries()].sort(([left], [right]) => left.localeCompare(right)),
    );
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
      const found = rows.find((row) => row._id === id);
      if (found) return found;
    }
    return undefined;
  }

  private find(id: string) {
    const found = this.findMutable(id);
    return found ? structuredClone(found) : null;
  }

  private indexedQuery(table: string, index: string, build: (range: Range) => unknown) {
    const filters: Array<[string, unknown]> = [];
    const range: Range = {
      eq: (field, value) => {
        filters.push([field, value]);
        return range;
      },
    };
    build(range);
    const matches = (direction: "asc" | "desc" = "asc") => {
      const rows = this.rows(table)
        .filter((row) => filters.every(([field, value]) => row[field] === value));
      if (index === "by_author_completed") {
        rows.sort((left, right) =>
          Number(left.completedAt) - Number(right.completedAt)
          || left._creationTime - right._creationTime);
      } else if (index.endsWith("_order")) {
        rows.sort((left, right) =>
          Number(left.sortOrder ?? 0) - Number(right.sortOrder ?? 0)
          || left._creationTime - right._creationTime);
      }
      if (direction === "desc") rows.reverse();
      return structuredClone(rows);
    };
    const selection = (direction: "asc" | "desc" = "asc") => ({
      first: async () => matches(direction)[0] ?? null,
      take: async (limit: number) => matches(direction).slice(0, limit),
    });
    return {
      ...selection(),
      order: (direction: "asc" | "desc") => selection(direction),
    };
  }
}

async function seedTask(
  memory: MemoryConvex,
  overrides: Record<string, unknown>,
) {
  return memory.seed("agentTasks", {
    authorId: AUTHOR_ID,
    lookupKey: `lookup-${Math.random()}`,
    idempotencyKey: "key",
    requestChecksum: "checksum",
    source: "delegated",
    kind: "package",
    label: "Agent task",
    status: "completed",
    resultJson: "{}",
    recoveryJson: '{"records":[]}',
    affectedRecords: [],
    createdAt: 1,
    completedAt: 1,
    ...overrides,
  });
}

describe("latest agent task revert foundation", () => {
  it("atomically restores story relationships and chapter blocks with one new revision", async () => {
    const memory = new MemoryConvex();
    await memory.seed("users", { clerkUserId: "author", role: "author" });
    const oldTagId = await memory.seed("tags", {
      authorId: AUTHOR_ID, kind: "genre", name: "Old", slug: "old", revision: 1,
    });
    const newTagId = await memory.seed("tags", {
      authorId: AUTHOR_ID, kind: "trope", name: "New", slug: "new", revision: 1,
    });
    const storyId = await memory.seed("stories", {
      authorId: AUTHOR_ID,
      title: "After",
      slug: "story",
      synopsis: "After synopsis.",
      status: "draft",
      featured: false,
      tagIds: [newTagId],
      warningTagIds: [],
      sortOrder: 1,
      revision: 2,
      createdAt: 1,
      updatedAt: 2,
    });
    await memory.seed("storyTags", {
      storyId, tagId: newTagId, tagKind: "trope", createdAt: 2,
    });
    const chapterId = await memory.seed("chapters", {
      storyId,
      authorId: AUTHOR_ID,
      title: "After chapter",
      slug: "chapter",
      status: "draft",
      sortOrder: 1,
      wordCount: 2,
      revision: 3,
      createdAt: 1,
      updatedAt: 2,
    });
    await memory.seed("chapterBlocks", {
      chapterId, storyId, sortOrder: 1, kind: "paragraph", text: "New prose.",
      createdAt: 2, updatedAt: 2,
    });

    await seedTask(memory, {
      completedAt: 20,
      affectedRecords: [
        { resource: "taxonomy", id: newTagId, created: true, resultingRevision: 1 },
        { resource: "story", id: storyId, created: false, beforeRevision: 1, resultingRevision: 2 },
        { resource: "chapter", id: chapterId, created: false, beforeRevision: 2, resultingRevision: 3 },
      ],
      recoveryJson: JSON.stringify({ records: [
        {
          resource: "taxonomy",
          id: newTagId,
          created: true,
          safety: { kind: "trope", slug: "new", unpublished: true },
        },
        {
          resource: "story",
          id: storyId,
          created: false,
          before: {
            authorId: AUTHOR_ID,
            title: "Before",
            slug: "story",
            synopsis: "Before synopsis.",
            status: "draft",
            featured: false,
            tagIds: [oldTagId],
            warningTagIds: [],
            sortOrder: 1,
            revision: 1,
            createdAt: 1,
            updatedAt: 1,
          },
        },
        {
          resource: "chapter",
          id: chapterId,
          created: false,
          before: {
            doc: {
              storyId,
              authorId: AUTHOR_ID,
              title: "Before chapter",
              slug: "chapter",
              status: "draft",
              sortOrder: 1,
              wordCount: 2,
              revision: 2,
              createdAt: 1,
              updatedAt: 1,
            },
            blocks: [{
              chapterId,
              storyId,
              sortOrder: 1,
              kind: "paragraph",
              text: "Old prose.",
              createdAt: 1,
              updatedAt: 1,
            }],
          },
        },
      ] }),
    });

    const result = await revertLatestAgentTask(memory.ctx as never, REQUESTER);

    expect(result.affectedRecords).toEqual([
      { resource: "taxonomy", id: newTagId, action: "deleted" },
      { resource: "story", id: storyId, action: "restored", revision: 3 },
      { resource: "chapter", id: chapterId, action: "restored", revision: 4 },
    ]);
    expect(memory.doc("tags", newTagId)).toBeUndefined();
    expect(memory.doc("stories", storyId)).toMatchObject({
      title: "Before", synopsis: "Before synopsis.", tagIds: [oldTagId], revision: 3,
    });
    expect(memory.docs("storyTags")).toMatchObject([
      { storyId, tagId: oldTagId, tagKind: "genre" },
    ]);
    expect(memory.doc("chapters", chapterId)).toMatchObject({
      title: "Before chapter", revision: 4,
    });
    expect(memory.docs("chapterBlocks")).toMatchObject([
      { chapterId, text: "Old prose." },
    ]);
    expect(memory.docs("agentTasks")).toMatchObject([{
      status: "reverted",
      revertedByAuthorId: AUTHOR_ID,
      revertedBySource: "delegated",
      revertedByAgentSessionId: "agentSessions:1",
    }]);
  });

  it("deletes an unchanged task-created draft graph while treating its internal links as safe", async () => {
    const memory = new MemoryConvex();
    const taxonomyId = await memory.seed("tags", {
      authorId: AUTHOR_ID, kind: "genre", name: "Gothic", slug: "gothic", revision: 1,
    });
    const seriesId = await memory.seed("series", {
      authorId: AUTHOR_ID, title: "Series", slug: "series", status: "draft", revision: 1,
    });
    const storyId = await memory.seed("stories", {
      authorId: AUTHOR_ID,
      seriesId,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [taxonomyId],
      warningTagIds: [],
      revision: 1,
    });
    await memory.seed("storyTags", {
      storyId, tagId: taxonomyId, tagKind: "genre", createdAt: 1,
    });
    const chapterId = await memory.seed("chapters", {
      storyId,
      authorId: AUTHOR_ID,
      title: "Chapter",
      slug: "chapter",
      status: "draft",
      sortOrder: 1,
      revision: 1,
    });
    await memory.seed("chapterBlocks", {
      chapterId, storyId, sortOrder: 1, kind: "paragraph", text: "Prose.",
    });
    const affectedRecords = [
      { resource: "taxonomy", id: taxonomyId, created: true, resultingRevision: 1 },
      { resource: "series", id: seriesId, created: true, resultingRevision: 1 },
      { resource: "story", id: storyId, created: true, resultingRevision: 1 },
      { resource: "chapter", id: chapterId, created: true, resultingRevision: 1 },
    ];
    await seedTask(memory, {
      completedAt: 10,
      affectedRecords,
      recoveryJson: JSON.stringify({ records: [
        { resource: "taxonomy", id: taxonomyId, created: true, safety: { kind: "genre", slug: "gothic", unpublished: true } },
        { resource: "series", id: seriesId, created: true, safety: { status: "draft", slug: "series" } },
        { resource: "story", id: storyId, created: true, safety: { status: "draft", slug: "story", seriesId } },
        { resource: "chapter", id: chapterId, created: true, safety: { status: "draft", slug: "chapter", storyId } },
      ] }),
    });

    await expect(revertLatestAgentTask(memory.ctx as never, REQUESTER)).resolves.toMatchObject({
      status: "reverted",
      affectedRecords: [
        { action: "deleted" },
        { action: "deleted" },
        { action: "deleted" },
        { action: "deleted" },
      ],
    });
    expect(memory.docs("tags")).toHaveLength(0);
    expect(memory.docs("series")).toHaveLength(0);
    expect(memory.docs("stories")).toHaveLength(0);
    expect(memory.docs("storyTags")).toHaveLength(0);
    expect(memory.docs("chapters")).toHaveLength(0);
    expect(memory.docs("chapterBlocks")).toHaveLength(0);
  });

  it("preflights revision drift and external references with zero writes", async () => {
    const drift = new MemoryConvex();
    const storyId = await drift.seed("stories", {
      authorId: AUTHOR_ID,
      title: "Later edit",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      revision: 3,
    });
    await seedTask(drift, {
      completedAt: 10,
      affectedRecords: [
        { resource: "story", id: storyId, created: false, beforeRevision: 1, resultingRevision: 2 },
      ],
      recoveryJson: JSON.stringify({ records: [{
        resource: "story",
        id: storyId,
        created: false,
        before: {
          authorId: AUTHOR_ID,
          title: "Before",
          slug: "story",
          synopsis: "Synopsis.",
          status: "draft",
          featured: false,
          tagIds: [],
          warningTagIds: [],
          revision: 1,
        },
      }] }),
    });
    const driftBefore = drift.snapshot();
    const driftWrites = drift.writes;
    await expect(revertLatestAgentTask(drift.ctx as never, REQUESTER))
      .rejects.toThrow("REVERT_CONFLICT");
    expect(drift.snapshot()).toEqual(driftBefore);
    expect(drift.writes).toBe(driftWrites);

    const referenced = new MemoryConvex();
    const taxonomyId = await referenced.seed("tags", {
      authorId: AUTHOR_ID, kind: "genre", name: "Tag", slug: "tag", revision: 1,
    });
    const otherStoryId = await referenced.seed("stories", {
      authorId: AUTHOR_ID,
      title: "External",
      slug: "external",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [taxonomyId],
      warningTagIds: [],
      revision: 1,
    });
    await referenced.seed("storyTags", {
      storyId: otherStoryId, tagId: taxonomyId, tagKind: "genre",
    });
    await seedTask(referenced, {
      completedAt: 10,
      affectedRecords: [
        { resource: "taxonomy", id: taxonomyId, created: true, resultingRevision: 1 },
      ],
      recoveryJson: JSON.stringify({ records: [{
        resource: "taxonomy",
        id: taxonomyId,
        created: true,
        safety: { kind: "genre", slug: "tag", unpublished: true },
      }] }),
    });
    const referenceBefore = referenced.snapshot();
    const referenceWrites = referenced.writes;
    await expect(revertLatestAgentTask(referenced.ctx as never, REQUESTER))
      .rejects.toThrow("REVERT_CONFLICT");
    expect(referenced.snapshot()).toEqual(referenceBefore);
    expect(referenced.writes).toBe(referenceWrites);
  });

  it("preflights reclaimed global and chapter routing slugs with zero writes", async () => {
    const global = new MemoryConvex();
    const changedStoryId = await global.seed("stories", {
      authorId: AUTHOR_ID,
      title: "Changed",
      slug: "changed",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      revision: 2,
    });
    await global.seed("stories", {
      authorId: AUTHOR_ID,
      title: "Claimed",
      slug: "original",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      revision: 1,
    });
    await seedTask(global, {
      completedAt: 10,
      affectedRecords: [
        { resource: "story", id: changedStoryId, created: false, beforeRevision: 1, resultingRevision: 2 },
      ],
      recoveryJson: JSON.stringify({ records: [{
        resource: "story",
        id: changedStoryId,
        created: false,
        before: {
          authorId: AUTHOR_ID,
          title: "Original",
          slug: "original",
          synopsis: "Synopsis.",
          status: "draft",
          featured: false,
          tagIds: [],
          warningTagIds: [],
          revision: 1,
        },
      }] }),
    });
    global.docs("storyTags");
    const globalBefore = global.snapshot();
    const globalWrites = global.writes;
    await expect(revertLatestAgentTask(global.ctx as never, REQUESTER))
      .rejects.toThrow("REVERT_CONFLICT");
    expect(global.snapshot()).toEqual(globalBefore);
    expect(global.writes).toBe(globalWrites);

    const scoped = new MemoryConvex();
    const storyId = await scoped.seed("stories", {
      authorId: AUTHOR_ID,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      revision: 1,
    });
    const changedChapterId = await scoped.seed("chapters", {
      storyId,
      authorId: AUTHOR_ID,
      title: "Changed",
      slug: "changed",
      status: "draft",
      sortOrder: 1,
      revision: 2,
    });
    await scoped.seed("chapters", {
      storyId,
      authorId: AUTHOR_ID,
      title: "Claimed",
      slug: "original",
      status: "draft",
      sortOrder: 2,
      revision: 1,
    });
    await seedTask(scoped, {
      completedAt: 10,
      affectedRecords: [
        { resource: "chapter", id: changedChapterId, created: false, beforeRevision: 1, resultingRevision: 2 },
      ],
      recoveryJson: JSON.stringify({ records: [{
        resource: "chapter",
        id: changedChapterId,
        created: false,
        before: {
          storyId,
          authorId: AUTHOR_ID,
          title: "Original",
          slug: "original",
          status: "draft",
          sortOrder: 1,
          revision: 1,
        },
      }] }),
    });
    const scopedBefore = scoped.snapshot();
    const scopedWrites = scoped.writes;
    await expect(revertLatestAgentTask(scoped.ctx as never, REQUESTER))
      .rejects.toThrow("REVERT_CONFLICT");
    expect(scoped.snapshot()).toEqual(scopedBefore);
    expect(scoped.writes).toBe(scopedWrites);
  });

  it("fails closed before filtering an oversized chapter routing set", async () => {
    const memory = new MemoryConvex();
    const storyId = await memory.seed("stories", {
      authorId: AUTHOR_ID,
      title: "Large story",
      slug: "large-story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      revision: 1,
    });
    const changedChapterId = await memory.seed("chapters", {
      storyId,
      authorId: AUTHOR_ID,
      title: "Changed",
      slug: "changed",
      status: "draft",
      sortOrder: 0,
      revision: 2,
    });
    for (let index = 0; index < 200; index += 1) {
      await memory.seed("chapters", {
        storyId,
        authorId: AUTHOR_ID,
        title: `Chapter ${index}`,
        slug: `chapter-${index}`,
        status: "draft",
        sortOrder: index + 1,
        revision: 1,
      });
    }
    await memory.seed("chapters", {
      storyId,
      authorId: AUTHOR_ID,
      title: "Hidden conflict",
      slug: "original",
      status: "draft",
      sortOrder: 201,
      revision: 1,
    });
    await seedTask(memory, {
      completedAt: 10,
      affectedRecords: [
        { resource: "chapter", id: changedChapterId, created: false, beforeRevision: 1, resultingRevision: 2 },
      ],
      recoveryJson: JSON.stringify({ records: [{
        resource: "chapter",
        id: changedChapterId,
        created: false,
        before: {
          storyId,
          authorId: AUTHOR_ID,
          title: "Original",
          slug: "original",
          status: "draft",
          sortOrder: 0,
          revision: 1,
        },
      }] }),
    });
    const before = memory.snapshot();
    const writes = memory.writes;

    await expect(revertLatestAgentTask(memory.ctx as never, REQUESTER))
      .rejects.toThrow("REVERT_CONFLICT");
    expect(memory.snapshot()).toEqual(before);
    expect(memory.writes).toBe(writes);
  });

  it("never falls back to an older task after the newest task is reverted", async () => {
    const memory = new MemoryConvex();
    const olderTaskId = await seedTask(memory, { completedAt: 10 });
    const newestTaskId = await seedTask(memory, { completedAt: 20 });

    await revertLatestAgentTask(memory.ctx as never, {
      authorId: AUTHOR_ID,
      source: "author-cookie",
    });
    expect(memory.doc("agentTasks", newestTaskId)).toMatchObject({ status: "reverted" });
    expect(memory.doc("agentTasks", olderTaskId)).toMatchObject({ status: "completed" });

    const before = memory.snapshot();
    const writes = memory.writes;
    await expect(revertLatestAgentTask(memory.ctx as never, REQUESTER))
      .rejects.toThrow("REVERT_CONFLICT");
    expect(memory.snapshot()).toEqual(before);
    expect(memory.writes).toBe(writes);
  });

  it("rejects published or scheduled task-created records before deletion", async () => {
    const memory = new MemoryConvex();
    const storyId = await memory.seed("stories", {
      authorId: AUTHOR_ID,
      title: "Story",
      slug: "story",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      revision: 1,
    });
    const chapterId = await memory.seed("chapters", {
      storyId,
      authorId: AUTHOR_ID,
      title: "Chapter",
      slug: "chapter",
      status: "scheduled",
      scheduledFor: 123,
      sortOrder: 1,
      revision: 1,
    });
    await seedTask(memory, {
      completedAt: 10,
      affectedRecords: [
        { resource: "chapter", id: chapterId, created: true, resultingRevision: 1 },
      ],
      recoveryJson: JSON.stringify({ records: [{
        resource: "chapter",
        id: chapterId,
        created: true,
        safety: { status: "draft", slug: "chapter", storyId },
      }] }),
    });
    const before = memory.snapshot();
    const writes = memory.writes;

    await expect(revertLatestAgentTask(memory.ctx as never, REQUESTER))
      .rejects.toThrow("REVERT_CONFLICT");
    expect(memory.snapshot()).toEqual(before);
    expect(memory.writes).toBe(writes);
  });
});
