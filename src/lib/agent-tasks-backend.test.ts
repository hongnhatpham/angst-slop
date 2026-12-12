import { describe, expect, it, vi } from "vitest";
import type { GenericId } from "convex/values";
import {
  canonicalAgentTaskChecksum,
  runAgentTaskIdempotently,
  type AgentTaskInput,
} from "../../convex/agentTasks";

type TaskDoc = Record<string, unknown> & {
  _id: GenericId<"agentTasks">;
  _creationTime: number;
};

function createContext() {
  const tasks: TaskDoc[] = [];
  let nextId = 1;
  const ctx = {
    db: {
      query: (table: string) => {
        if (table !== "agentTasks") throw new Error(`unexpected table ${table}`);
        return {
          withIndex: (
            index: string,
            build: (query: { eq: (field: string, value: string) => unknown }) => unknown,
          ) => {
            if (index !== "by_lookup_key") throw new Error(`unexpected index ${index}`);
            let lookupKey = "";
            build({
              eq: (field, value) => {
                if (field !== "lookupKey") throw new Error(`unexpected field ${field}`);
                lookupKey = value;
                return undefined;
              },
            });
            return {
              unique: async () => {
                const matches = tasks.filter((task) => task.lookupKey === lookupKey);
                if (matches.length > 1) throw new Error("duplicate test lookup key");
                return matches[0] ?? null;
              },
            };
          },
        };
      },
      insert: async (table: string, value: Record<string, unknown>) => {
        if (table !== "agentTasks") throw new Error(`unexpected table ${table}`);
        const id = `agent-task-${nextId++}` as GenericId<"agentTasks">;
        tasks.push({ ...value, _id: id, _creationTime: Date.now() });
        return id;
      },
    },
  };
  return { ctx, tasks };
}

const authorOne = "author-1" as GenericId<"users">;
const authorTwo = "author-2" as GenericId<"users">;

function input(
  overrides: Partial<AgentTaskInput> = {},
): AgentTaskInput {
  return {
    authorId: authorOne,
    source: "delegated",
    agentSessionId: "session-1" as GenericId<"agentSessions">,
    agentLabel: "Writing agent",
    kind: "command",
    label: "Revise story title",
    idempotencyKey: "f5d937a7-7248-4fc3-a24c-70703e58884a",
    request: {
      command: "story.update",
      input: { id: "story-1", expectedRevision: 2, title: "Revised" },
    },
    ...overrides,
  };
}

describe("agent task idempotency foundation", () => {
  it("uses a canonical, key-order-independent request checksum", () => {
    expect(canonicalAgentTaskChecksum({ a: 1, nested: { z: true, b: "two" } }))
      .toBe(canonicalAgentTaskChecksum({ nested: { b: "two", z: true }, a: 1 }));
    expect(canonicalAgentTaskChecksum({ a: 1 }))
      .not.toBe(canonicalAgentTaskChecksum({ a: 2 }));
  });

  it("records completion once and returns the recorded result on retry", async () => {
    const { ctx, tasks } = createContext();
    const execute = vi.fn(async () => ({
      result: { id: "story-1", revision: 3 },
      affectedRecords: [{
        resource: "story" as const,
        id: "story-1",
        created: false,
        beforeRevision: 2,
        resultingRevision: 3,
      }],
      recovery: {
        records: [{
          resource: "story" as const,
          id: "story-1",
          created: false as const,
          before: { id: "story-1", title: "Before", revision: 2 },
        }],
      },
    }));

    const first = await runAgentTaskIdempotently(ctx as never, input(), execute);
    const replay = await runAgentTaskIdempotently(ctx as never, input(), execute);

    expect(execute).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ replayed: false, result: { id: "story-1", revision: 3 } });
    expect(replay).toEqual({ ...first, replayed: true });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      authorId: authorOne,
      source: "delegated",
      agentSessionId: "session-1",
      kind: "command",
      status: "completed",
      resultJson: '{"id":"story-1","revision":3}',
      recoveryJson: '{"records":[{"before":{"id":"story-1","revision":2,"title":"Before"},"created":false,"id":"story-1","resource":"story"}]}',
      affectedRecords: [{
        resource: "story",
        id: "story-1",
        created: false,
        beforeRevision: 2,
        resultingRevision: 3,
      }],
    });
    expect(tasks[0]).not.toHaveProperty("request");
    expect(tasks[0]).not.toHaveProperty("deviceSecret");
  });

  it("rejects reuse of an author-scoped key for a different request", async () => {
    const { ctx } = createContext();
    const completion = async () => ({
      result: { ok: true },
      affectedRecords: [],
      recovery: { records: [] },
    });
    await runAgentTaskIdempotently(ctx as never, input(), completion);

    await expect(runAgentTaskIdempotently(
      ctx as never,
      input({ request: { command: "series.create", input: { title: "Other" } } }),
      completion,
    )).rejects.toThrow("IDEMPOTENCY_CONFLICT");
  });

  it("allows different authors to use the same idempotency key independently", async () => {
    const { ctx, tasks } = createContext();
    const completion = async () => ({
      result: { ok: true },
      affectedRecords: [],
      recovery: { records: [] },
    });

    await runAgentTaskIdempotently(ctx as never, input(), completion);
    await runAgentTaskIdempotently(
      ctx as never,
      input({ authorId: authorTwo, source: "author-cookie", agentSessionId: undefined }),
      completion,
    );

    expect(tasks).toHaveLength(2);
    expect(new Set(tasks.map((task) => task.lookupKey)).size).toBe(2);
  });

  it("rejects unbounded results and invalid affected revision transitions", async () => {
    const oversized = createContext();
    await expect(runAgentTaskIdempotently(
      oversized.ctx as never,
      input(),
      async () => ({
        result: "x".repeat(250_001),
        affectedRecords: [],
        recovery: { records: [] },
      }),
    )).rejects.toThrow("AGENT_TASK_RESULT_TOO_LARGE");
    expect(oversized.tasks).toHaveLength(0);

    const invalidRevision = createContext();
    await expect(runAgentTaskIdempotently(
      invalidRevision.ctx as never,
      input(),
      async () => ({
        result: { ok: true },
        affectedRecords: [{
          resource: "chapter",
          id: "chapter-1",
          created: false,
          beforeRevision: 4,
          resultingRevision: 6,
        }],
        recovery: {
          records: [{
            resource: "chapter",
            id: "chapter-1",
            created: false,
            before: { id: "chapter-1", revision: 4 },
          }],
        },
      }),
    )).rejects.toThrow("INVALID_AFFECTED_REVISION");
    expect(invalidRevision.tasks).toHaveLength(0);
  });

  it("requires matched before/safety recovery and bounds it without secrets", async () => {
    const missing = createContext();
    await expect(runAgentTaskIdempotently(
      missing.ctx as never,
      input(),
      async () => ({
        result: { ok: true },
        affectedRecords: [{
          resource: "story",
          id: "story-1",
          created: false,
          beforeRevision: 2,
          resultingRevision: 3,
        }],
        recovery: { records: [] },
      }),
    )).rejects.toThrow("INVALID_AGENT_TASK_RECOVERY");

    const secret = createContext();
    await expect(runAgentTaskIdempotently(
      secret.ctx as never,
      input(),
      async () => ({
        result: { ok: true },
        affectedRecords: [{
          resource: "story",
          id: "story-new",
          created: true,
          resultingRevision: 1,
        }],
        recovery: {
          records: [{
            resource: "story",
            id: "story-new",
            created: true,
            safety: { status: "draft", deviceSecret: "must-not-persist" },
          }],
        },
      }),
    )).rejects.toThrow("AGENT_TASK_SECRET_FORBIDDEN");

    const oversized = createContext();
    await expect(runAgentTaskIdempotently(
      oversized.ctx as never,
      input(),
      async () => ({
        result: { ok: true },
        affectedRecords: [{
          resource: "story",
          id: "story-new",
          created: true,
          resultingRevision: 1,
        }],
        recovery: {
          records: [{
            resource: "story",
            id: "story-new",
            created: true,
            safety: { status: "draft", snapshot: "x".repeat(400_001) },
          }],
        },
      }),
    )).rejects.toThrow("AGENT_TASK_RECOVERY_TOO_LARGE");
  });
});
