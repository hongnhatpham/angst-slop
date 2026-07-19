import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { GenericId } from "convex/values";
import { executeCommandForDelegated } from "../../convex/agentWrites";
import { digestAgentValue } from "./agent-session";

type TestDoc = Record<string, unknown> & { _id: string; _creationTime: number };
type IndexRange = { eq: (field: string, value: unknown) => IndexRange };
type RegisteredHandler = {
  _handler: (
    ctx: never,
    args: { deviceDigest: string; request: unknown },
  ) => Promise<unknown>;
};

const AUTHOR_SUBJECT = "delegated-write-author";
const AUTHOR_EMAIL = "delegated-author@example.test";
const DEVICE_SECRET = `as_${"A".repeat(43)}`;
const DIGEST_PEPPER = "delegated-write-test-pepper-with-thirty-two-characters";
const DEVICE_DIGEST = digestAgentValue("device", DEVICE_SECRET, DIGEST_PEPPER);
const previousAuthorSubject = process.env.ANGST_SLOP_AUTHOR_CLERK_USER_ID;
const previousAuthorSubjects = process.env.ANGST_SLOP_AUTHOR_CLERK_USER_IDS;
const previousAuthorEmail = process.env.ANGST_SLOP_AUTHOR_EMAIL;
const previousAuthorEmails = process.env.ANGST_SLOP_AUTHOR_EMAILS;

class MemoryConvex {
  private tables = new Map<string, TestDoc[]>();
  private counters = new Map<string, number>();
  readonly ctx = {
    db: {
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
      query: (table: string) => ({
        withIndex: (
          _index: string,
          build: (range: IndexRange) => unknown,
        ) => this.indexedQuery(table, build),
      }),
    },
  };

  async seed(table: string, value: Record<string, unknown>) {
    return await this.ctx.db.insert(table, value);
  }

  docs(table: string) {
    return structuredClone(this.rows(table));
  }

  async invoke(deviceDigest: string, request: unknown) {
    return await (executeCommandForDelegated as unknown as RegisteredHandler)._handler(
      this.ctx as never,
      { deviceDigest, request },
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

  private find(id: string) {
    for (const rows of this.tables.values()) {
      const found = rows.find((doc) => doc._id === id);
      if (found) return structuredClone(found);
    }
    return null;
  }

  private indexedQuery(
    table: string,
    build: (range: IndexRange) => unknown,
  ) {
    const filters: Array<[string, unknown]> = [];
    const range: IndexRange = {
      eq: (field, value) => {
        filters.push([field, value]);
        return range;
      },
    };
    build(range);
    const matches = () => structuredClone(
      this.rows(table).filter((doc) =>
        filters.every(([field, value]) => doc[field] === value)),
    );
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

function commandRequest() {
  return {
    schemaVersion: 1,
    label: "Delegated series create",
    idempotencyKey: "af72eedb-8550-4e6b-a359-f832c756ad84",
    command: {
      type: "series.create",
      input: { title: "Delegated Series", slug: "delegated-series" },
    },
  };
}

async function seededMemory(overrides: Record<string, unknown> = {}) {
  const memory = new MemoryConvex();
  const authorId = await memory.seed("users", {
    clerkUserId: AUTHOR_SUBJECT,
    email: AUTHOR_EMAIL,
    role: "author",
    createdAt: 1,
    updatedAt: 1,
  });
  const sessionId = await memory.seed("agentSessions", {
    authorSubject: AUTHOR_SUBJECT,
    authorId,
    authorEmail: AUTHOR_EMAIL,
    deviceDigest: DEVICE_DIGEST,
    agentLabel: "Delegated writer",
    scopes: ["content:read", "content:write"],
    status: "active",
    activeKey: "active",
    approvedAt: Date.now() - 1_000,
    expiresAt: Date.now() + 60_000,
    createdAt: Date.now() - 1_000,
    updatedAt: Date.now() - 1_000,
    ...overrides,
  });
  return { memory, authorId, sessionId };
}

beforeEach(() => {
  process.env.ANGST_SLOP_AUTHOR_CLERK_USER_ID = AUTHOR_SUBJECT;
  delete process.env.ANGST_SLOP_AUTHOR_CLERK_USER_IDS;
  delete process.env.ANGST_SLOP_AUTHOR_EMAIL;
  delete process.env.ANGST_SLOP_AUTHOR_EMAILS;
});

afterAll(() => {
  restoreEnv("ANGST_SLOP_AUTHOR_CLERK_USER_ID", previousAuthorSubject);
  restoreEnv("ANGST_SLOP_AUTHOR_CLERK_USER_IDS", previousAuthorSubjects);
  restoreEnv("ANGST_SLOP_AUTHOR_EMAIL", previousAuthorEmail);
  restoreEnv("ANGST_SLOP_AUTHOR_EMAILS", previousAuthorEmails);
});

describe("registered delegated write authorization", () => {
  it("executes with an active, allowed content:write session", async () => {
    const { memory, authorId, sessionId } = await seededMemory();
    const result = await memory.invoke(DEVICE_DIGEST, commandRequest()) as {
      replayed: boolean;
      result: { resource: string; created: boolean };
    };

    expect(result).toMatchObject({
      replayed: false,
      result: { resource: "series", created: true },
    });
    expect(memory.docs("series")).toMatchObject([{
      authorId,
      title: "Delegated Series",
      status: "draft",
      revision: 1,
    }]);
    expect(memory.docs("agentTasks")).toMatchObject([{
      authorId,
      source: "delegated",
      agentSessionId: sessionId,
      agentLabel: "Delegated writer",
      status: "completed",
    }]);
  });

  it("rejects an expired session", async () => {
    const { memory } = await seededMemory({ expiresAt: Date.now() - 1 });
    await expect(memory.invoke(DEVICE_DIGEST, commandRequest()))
      .rejects.toThrow("AGENT_SESSION_EXPIRED");
    expect(memory.docs("series")).toHaveLength(0);
  });

  it("rejects a revoked session", async () => {
    const { memory } = await seededMemory({ status: "revoked", revokedAt: Date.now() });
    await expect(memory.invoke(DEVICE_DIGEST, commandRequest()))
      .rejects.toThrow("AGENT_SESSION_REVOKED");
    expect(memory.docs("series")).toHaveLength(0);
  });

  it("rechecks and rejects a de-allowlisted author", async () => {
    const { memory } = await seededMemory();
    process.env.ANGST_SLOP_AUTHOR_CLERK_USER_ID = "someone-else";
    await expect(memory.invoke(DEVICE_DIGEST, commandRequest()))
      .rejects.toThrow("AUTHOR_REQUIRED");
    expect(memory.docs("series")).toHaveLength(0);
  });

  it("rejects a session whose author record is missing", async () => {
    const { memory } = await seededMemory({ authorId: "users:missing" as GenericId<"users"> });
    await expect(memory.invoke(DEVICE_DIGEST, commandRequest()))
      .rejects.toThrow("AUTHOR_REQUIRED");
    expect(memory.docs("series")).toHaveLength(0);
  });

  it("rejects a session without content:write", async () => {
    const { memory } = await seededMemory({ scopes: ["content:read"] });
    await expect(memory.invoke(DEVICE_DIGEST, commandRequest()))
      .rejects.toThrow("INSUFFICIENT_SCOPE");
    expect(memory.docs("series")).toHaveLength(0);
  });
});

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
