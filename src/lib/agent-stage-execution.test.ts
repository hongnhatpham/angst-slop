import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stagePackageForAuthor } from "../../convex/agentStages";
import { agentTaskLookupKey } from "../../convex/agentTasks";
import { executeCommandForAuthor } from "../../convex/agentWrites";
import {
  apply as applyChangeSet,
  create as createLegacyChangeSet,
  validate as validateChangeSet,
} from "../../convex/contentChangeSets";

type TestDoc = Record<string, unknown> & {
  _id: string;
  _creationTime: number;
};

type RuntimeRegisteredHandler = {
  _handler: (ctx: never, args: Record<string, unknown>) => unknown;
};

type TestIndexRange = {
  eq: (field: string, value: unknown) => TestIndexRange;
};

const AUTHOR_SUBJECT = "agent-stage-test-author";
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
            build: (range: TestIndexRange) => unknown,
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

  async patch(id: string, value: Record<string, unknown>) {
    await (this.ctx.db.patch as (
      id: string,
      value: Record<string, unknown>,
    ) => Promise<void>)(id, value);
  }

  docs(table: string) {
    return structuredClone(this.rows(table));
  }

  doc(table: string, id: string) {
    return this.docs(table).find((item) => item._id === id);
  }

  async invoke(handler: unknown, args: Record<string, unknown>) {
    const tablesBefore = structuredClone([...this.tables.entries()]);
    const countersBefore = structuredClone([...this.counters.entries()]);
    try {
      return await (handler as RuntimeRegisteredHandler)._handler(this.ctx as never, args);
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
          Number(left.sortOrder ?? left.order ?? 0) - Number(right.sortOrder ?? right.order ?? 0)
          || left._creationTime - right._creationTime);
      }
      return structuredClone(rows);
    };
    return {
      collect: async () => matches(),
      first: async () => matches()[0] ?? null,
      take: async (count: number) => matches().slice(0, count),
      order: (direction: "asc" | "desc") => ({
        take: async (count: number) => {
          const rows = matches();
          return (direction === "desc" ? rows.reverse() : rows).slice(0, count);
        },
      }),
      unique: async () => {
        const rows = matches();
        if (rows.length > 1) throw new Error("test unique query matched multiple records");
        return rows[0] ?? null;
      },
    };
  }
}

function completeDraftPackage(idempotencyKey: string) {
  return {
    schemaVersion: 1,
    label: "  Create a staged draft  ",
    idempotencyKey,
    mode: "stage",
    operations: [
      {
        operationId: "chapter",
        clientRef: "chapter",
        command: {
          type: "chapter.createDraft",
          input: {
            story: { clientRef: "story" },
            title: "Arrival",
            slug: "arrival",
            bodyMarkdown: "A **bold** arrival.",
          },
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
        operationId: "genre",
        clientRef: "genre",
        command: {
          type: "taxonomy.ensure",
          input: { kind: "genre", name: "Gothic", slug: "gothic" },
        },
      },
    ],
  };
}

function taxonomyOnlyPackage(idempotencyKey: string) {
  return {
    schemaVersion: 1,
    label: "Stage taxonomy",
    idempotencyKey,
    mode: "stage",
    operations: [{
      operationId: "genre",
      clientRef: "genre",
      command: {
        type: "taxonomy.create",
        input: { kind: "genre", name: "Gothic", slug: "gothic" },
      },
    }],
  };
}

function directCommand(idempotencyKey: string) {
  return {
    schemaVersion: 1,
    label: "Direct taxonomy",
    idempotencyKey,
    command: {
      type: "taxonomy.ensure",
      input: { kind: "trope", name: "Slow Burn", slug: "slow-burn" },
    },
  };
}

function legacyChangeSet(idempotencyKey: string) {
  return {
    schemaVersion: 1,
    label: "Legacy update",
    idempotencyKey,
    operations: [{
      operationId: "legacy",
      operation: "update",
      target: { type: "story", id: "stories:legacy-target" },
      expectedRevision: 1,
      patch: { title: "Legacy title" },
    }],
  };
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

async function stage(memory: MemoryConvex, request: unknown) {
  return await memory.invoke(stagePackageForAuthor, { request }) as {
    changeSetId: string;
    replayed: boolean;
    status: string;
  };
}

describe("optional agent package staging", () => {
  it("stores a bounded canonical package without writing active content or a task", async () => {
    const memory = new MemoryConvex();
    const request = completeDraftPackage("8ef3261e-0e17-4b65-8fe6-ed499d004dca");

    const first = await stage(memory, request);
    const replay = await stage(memory, request);

    expect(first).toMatchObject({ status: "validated", replayed: false });
    expect(replay).toEqual({ ...first, replayed: true });
    expect(memory.docs("contentChangeSets")).toHaveLength(1);
    expect(memory.docs("tags")).toHaveLength(0);
    expect(memory.docs("stories")).toHaveLength(0);
    expect(memory.docs("chapters")).toHaveLength(0);
    expect(memory.docs("agentTasks")).toHaveLength(0);

    const stored = memory.docs("contentChangeSets")[0];
    const contentPackage = JSON.parse(String(stored.packageJson));
    expect(stored).toMatchObject({
      contractKind: "agent-package",
      status: "validated",
      label: "Create a staged draft",
    });
    expect(contentPackage.operations.map((operation: { operationId: string }) => operation.operationId))
      .toEqual(["genre", "story", "chapter"]);
    expect(contentPackage.operations[2].command.input.bodyMarkdown)
      .toBe("A **bold** arrival\\.");

    await expect(stage(memory, {
      ...taxonomyOnlyPackage("5e141ef3-eb50-4a99-bf46-ed883b6755f2"),
      label: "é".repeat(251),
    })).rejects.toThrow("LIMIT_EXCEEDED");
    expect(memory.docs("contentChangeSets")).toHaveLength(1);
  });

  it("rejects a staged-key body conflict and an already executed key", async () => {
    const staged = new MemoryConvex();
    const request = taxonomyOnlyPackage("c3cc9d64-f9e0-4c74-81a7-19a90722baef");
    await stage(staged, request);
    await expect(stage(staged, {
      ...request,
      label: "Different request body",
    })).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    expect(staged.docs("contentChangeSets")).toHaveLength(1);

    const executed = new MemoryConvex();
    const authorId = await seedAuthor(executed);
    const executedKey = "ca81416b-01f9-4f78-a238-c41b546f294b";
    await executed.seed("agentTasks", {
      authorId,
      lookupKey: agentTaskLookupKey(authorId as never, executedKey),
      idempotencyKey: executedKey,
      status: "completed",
    });
    await expect(stage(executed, taxonomyOnlyPackage(executedKey)))
      .rejects.toThrow("IDEMPOTENCY_CONFLICT: idempotency key was already executed");
    expect(executed.docs("contentChangeSets")).toHaveLength(0);
  });

  it("validation rechecks current revisions, slugs, and taxonomy kinds", async () => {
    const revisions = new MemoryConvex();
    const revisionAuthorId = await seedAuthor(revisions);
    const storyId = await revisions.seed("stories", {
      authorId: revisionAuthorId,
      title: "Before",
      slug: "before",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    const revisionStage = await stage(revisions, {
      schemaVersion: 1,
      label: "Update story",
      idempotencyKey: "0e3d793f-b721-4c0a-ac3f-82c29097ad26",
      mode: "stage",
      operations: [{
        operationId: "update",
        command: {
          type: "story.update",
          input: { target: { id: storyId }, expectedRevision: 1, title: "After" },
        },
      }],
    });
    await revisions.patch(storyId, { revision: 2 });
    await expect(revisions.invoke(validateChangeSet, {
      changeSetId: revisionStage.changeSetId,
    })).rejects.toThrow("REVISION_CONFLICT");

    const slugs = new MemoryConvex();
    const slugAuthorId = await seedAuthor(slugs);
    const slugStage = await stage(slugs, {
      schemaVersion: 1,
      label: "Create story",
      idempotencyKey: "f16043bf-a0e3-4d96-85a7-4183ee74bb93",
      mode: "stage",
      operations: [{
        operationId: "story",
        command: {
          type: "story.create",
          input: { title: "Future", slug: "future", synopsis: "Synopsis." },
        },
      }],
    });
    await slugs.seed("stories", {
      authorId: slugAuthorId,
      title: "Conflicting",
      slug: "future",
      synopsis: "Synopsis.",
      status: "draft",
      featured: false,
      tagIds: [],
      warningTagIds: [],
      sortOrder: 1,
      revision: 1,
    });
    await expect(slugs.invoke(validateChangeSet, {
      changeSetId: slugStage.changeSetId,
    })).rejects.toThrow("SLUG_CONFLICT");

    const kinds = new MemoryConvex();
    const kindAuthorId = await seedAuthor(kinds);
    const taxonomyId = await kinds.seed("tags", {
      authorId: kindAuthorId,
      kind: "genre",
      name: "Gothic",
      slug: "gothic",
      revision: 1,
    });
    const kindStage = await stage(kinds, {
      schemaVersion: 1,
      label: "Relate taxonomy",
      idempotencyKey: "99011814-dbf6-48f7-87ca-4c77c90c300a",
      mode: "stage",
      operations: [{
        operationId: "story",
        command: {
          type: "story.create",
          input: {
            title: "Kind Check",
            slug: "kind-check",
            synopsis: "Synopsis.",
            tags: [{ id: taxonomyId }],
          },
        },
      }],
    });
    await kinds.patch(taxonomyId, { kind: "warning" });
    await expect(kinds.invoke(validateChangeSet, {
      changeSetId: kindStage.changeSetId,
    })).rejects.toThrow("TAXONOMY_KIND_MISMATCH");
  });

  it("applies a staged package once with one completed task and recovery", async () => {
    const memory = new MemoryConvex();
    const staged = await stage(
      memory,
      completeDraftPackage("659b944d-6fbd-4e21-aa5b-dd6e5c7e29dc"),
    );

    const validation = await memory.invoke(validateChangeSet, {
      changeSetId: staged.changeSetId,
    }) as { status: string; validation: { valid: boolean } };
    expect(validation).toMatchObject({ status: "validated", validation: { valid: true } });

    const applied = await memory.invoke(applyChangeSet, {
      changeSetId: staged.changeSetId,
    }) as { status: string; appliedAt: number; result: unknown };
    const retry = await memory.invoke(applyChangeSet, {
      changeSetId: staged.changeSetId,
    });

    expect(applied.status).toBe("applied");
    expect(retry).toEqual(applied);
    expect(memory.docs("tags")).toMatchObject([{ kind: "genre", slug: "gothic", revision: 1 }]);
    expect(memory.docs("stories")).toMatchObject([{
      status: "draft",
      slug: "the-house",
      revision: 1,
    }]);
    expect(memory.docs("chapters")).toMatchObject([{
      status: "draft",
      slug: "arrival",
      revision: 1,
    }]);
    expect(memory.docs("chapterBlocks")).toHaveLength(1);

    const tasks = memory.docs("agentTasks");
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      kind: "package",
      status: "completed",
      affectedRecords: [
        { resource: "taxonomy", created: true, resultingRevision: 1 },
        { resource: "story", created: true, resultingRevision: 1 },
        { resource: "chapter", created: true, resultingRevision: 1 },
      ],
    });
    expect(JSON.parse(String(tasks[0].recoveryJson)).records).toHaveLength(3);
    expect(memory.doc("contentChangeSets", staged.changeSetId)).toMatchObject({
      status: "applied",
      appliedAt: applied.appliedAt,
      result: applied.result,
    });
  });

  it("revalidates at apply and leaves stale staged content and tasks untouched", async () => {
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
    const staged = await stage(memory, {
      schemaVersion: 1,
      label: "Stale update",
      idempotencyKey: "7a524f14-5cc5-451a-b2b4-f8208a0e0474",
      mode: "stage",
      operations: [{
        operationId: "story",
        command: {
          type: "story.update",
          input: {
            target: { id: storyId },
            expectedRevision: 1,
            title: "Agent title",
          },
        },
      }],
    });
    await memory.invoke(validateChangeSet, { changeSetId: staged.changeSetId });

    await memory.patch(storyId, {
      title: "Concurrent title",
      revision: 2,
      updatedAt: 2,
    });
    const changeSetBeforeApply = memory.doc("contentChangeSets", staged.changeSetId);

    await expect(memory.invoke(applyChangeSet, {
      changeSetId: staged.changeSetId,
    })).rejects.toThrow("REVISION_CONFLICT");

    expect(memory.doc("stories", storyId)).toMatchObject({
      title: "Concurrent title",
      revision: 2,
      updatedAt: 2,
    });
    expect(memory.docs("agentTasks")).toHaveLength(0);
    expect(memory.doc("contentChangeSets", staged.changeSetId)).toEqual(changeSetBeforeApply);
    expect(memory.doc("contentChangeSets", staged.changeSetId)).toMatchObject({
      status: "validated",
    });
    expect(memory.doc("contentChangeSets", staged.changeSetId)).not.toHaveProperty("appliedAt");
  });

  it("keeps idempotency keys isolated across direct, staged, legacy, and completed-task generations", async () => {
    const directFirst = new MemoryConvex();
    await seedAuthor(directFirst);
    const directKey = "82802249-9fcc-4899-9157-a7f8967b91f6";
    const directRequest = directCommand(directKey);
    const directResult = await directFirst.invoke(executeCommandForAuthor, {
      request: directRequest,
    }) as { agentTaskId: string; replayed: boolean };
    const directReplay = await directFirst.invoke(executeCommandForAuthor, {
      request: directRequest,
    });
    expect(directResult.replayed).toBe(false);
    expect(directReplay).toEqual({ ...directResult, replayed: true });
    expect(directFirst.docs("agentTasks")).toHaveLength(1);
    await expect(stage(directFirst, taxonomyOnlyPackage(directKey)))
      .rejects.toThrow("IDEMPOTENCY_CONFLICT");
    await expect(directFirst.invoke(createLegacyChangeSet, {
      request: legacyChangeSet(directKey),
    })).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    expect(directFirst.docs("contentChangeSets")).toHaveLength(0);

    const stageFirst = new MemoryConvex();
    await seedAuthor(stageFirst);
    const stageKey = "56e460ee-3ca9-4352-ac9d-2b704b55d9e5";
    const stageRequest = taxonomyOnlyPackage(stageKey);
    const staged = await stage(stageFirst, stageRequest);
    expect(await stage(stageFirst, stageRequest)).toEqual({ ...staged, replayed: true });
    await expect(stageFirst.invoke(executeCommandForAuthor, {
      request: directCommand(stageKey),
    })).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    await expect(stageFirst.invoke(createLegacyChangeSet, {
      request: legacyChangeSet(stageKey),
    })).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    expect(stageFirst.docs("contentChangeSets")).toHaveLength(1);
    expect(stageFirst.docs("agentTasks")).toHaveLength(0);

    const legacyFirst = new MemoryConvex();
    await seedAuthor(legacyFirst);
    const legacyKey = "5d2fb1c8-5bd1-48ee-98bc-7273e451b130";
    const legacyRequest = legacyChangeSet(legacyKey);
    const legacyResult = await legacyFirst.invoke(createLegacyChangeSet, {
      request: legacyRequest,
    });
    expect(await legacyFirst.invoke(createLegacyChangeSet, {
      request: legacyRequest,
    })).toEqual(legacyResult);
    await expect(legacyFirst.invoke(executeCommandForAuthor, {
      request: directCommand(legacyKey),
    })).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    await expect(stage(legacyFirst, taxonomyOnlyPackage(legacyKey)))
      .rejects.toThrow("IDEMPOTENCY_CONFLICT");
    expect(legacyFirst.docs("contentChangeSets")).toHaveLength(1);
    expect(legacyFirst.docs("contentChangeSetOperations")).toHaveLength(1);
    expect(legacyFirst.docs("agentTasks")).toHaveLength(0);
  });
});
