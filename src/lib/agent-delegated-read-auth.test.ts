import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readForDelegated } from "../../convex/agentReads";
import { digestAgentValue } from "./agent-session";

type Doc = Record<string, unknown> & { _id: string; _creationTime: number };
type DelegatedHandler = (
  ctx: unknown,
  args: { deviceDigest: string; request: unknown },
) => Promise<unknown>;
const delegatedHandler = (readForDelegated as unknown as { _handler: DelegatedHandler })._handler;

const AUTHOR_SUBJECT = "author_subject";
const AUTHOR_EMAIL = "author@example.test";
const AUTHOR_ID = "user_1";
const DEVICE_SECRET = `as_${"A".repeat(43)}`;
const PEPPER = "test-pepper-for-delegated-read-auth";
const DEVICE_DIGEST = digestAgentValue("device", DEVICE_SECRET, PEPPER);
const AUTHOR_ENV_NAMES = [
  "ANGST_SLOP_AUTHOR_CLERK_USER_ID",
  "ANGST_SLOP_AUTHOR_CLERK_USER_IDS",
  "ANGST_SLOP_AUTHOR_EMAIL",
  "ANGST_SLOP_AUTHOR_EMAILS",
] as const;
let previousEnvironment: Record<string, string | undefined>;

describe.sequential("delegated read authorization behavior", () => {
  beforeEach(() => {
    previousEnvironment = Object.fromEntries(
      AUTHOR_ENV_NAMES.map((name) => [name, process.env[name]]),
    );
    for (const name of AUTHOR_ENV_NAMES) delete process.env[name];
    process.env.ANGST_SLOP_AUTHOR_CLERK_USER_ID = AUTHOR_SUBJECT;
  });

  afterEach(() => {
    for (const name of AUTHOR_ENV_NAMES) {
      const value = previousEnvironment[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("authorizes an active read-capable session from its HMAC digest", async () => {
    const result = await delegatedRead(context());
    expect(result).toMatchObject({
      resource: "taxonomy",
      items: [],
      page: { count: 0, hasMore: false },
    });
  });

  it("rejects an expired session", async () => {
    await expect(delegatedRead(context({ expiresAt: Date.now() - 1 })))
      .rejects.toThrow("AGENT_SESSION_EXPIRED");
  });

  it("rejects a revoked session", async () => {
    await expect(delegatedRead(context({ status: "revoked" })))
      .rejects.toThrow("AGENT_SESSION_REVOKED");
  });

  it("rejects a session after its author is removed from the live allowlist", async () => {
    process.env.ANGST_SLOP_AUTHOR_CLERK_USER_ID = "different_author";
    await expect(delegatedRead(context()))
      .rejects.toThrow("AUTHOR_REQUIRED");
  });

  it("rejects a session whose stored Convex author no longer exists", async () => {
    await expect(delegatedRead(context({}, false)))
      .rejects.toThrow("AUTHOR_REQUIRED");
  });

  it("rejects a session without content:read", async () => {
    await expect(delegatedRead(context({ scopes: ["content:write"] })))
      .rejects.toThrow("INSUFFICIENT_SCOPE");
  });
});

function delegatedRead(ctx: unknown) {
  return delegatedHandler(ctx, {
    deviceDigest: DEVICE_DIGEST,
    request: { resource: "taxonomy" },
  });
}

function context(
  sessionPatch: Record<string, unknown> = {},
  includeAuthor = true,
) {
  const now = Date.now();
  const session: Doc = {
    _id: "session_1",
    _creationTime: now,
    deviceDigest: DEVICE_DIGEST,
    authorSubject: AUTHOR_SUBJECT,
    authorEmail: AUTHOR_EMAIL,
    authorId: AUTHOR_ID,
    agentLabel: "Test agent",
    scopes: ["content:read", "content:write"],
    status: "active",
    expiresAt: now + 60_000,
    ...sessionPatch,
  };
  const author: Doc = {
    _id: AUTHOR_ID,
    _creationTime: now,
    clerkUserId: AUTHOR_SUBJECT,
  };
  return fakeContext({
    agentSessions: [session],
    users: includeAuthor ? [author] : [],
    tags: [],
    stories: [],
    chapters: [],
  });
}

function fakeContext(tables: Record<string, Doc[]>) {
  const db = {
    query(table: string) {
      return query(tables[table] ?? []);
    },
    async get(id: string) {
      return Object.values(tables).flat().find((document) => document._id === id) ?? null;
    },
  };
  return { db };
}

function query(documents: Doc[]) {
  const builder = (items: Doc[]) => ({
    withIndex(_index: string, apply: (range: unknown) => unknown) {
      const equality: [string, unknown][] = [];
      const range = {
        eq(field: string, value: unknown) {
          equality.push([field, value]);
          return range;
        },
      };
      apply(range);
      return builder(items.filter((document) =>
        equality.every(([field, value]) => document[field] === value),
      ));
    },
    async first() {
      return items[0] ?? null;
    },
    async take(limit: number) {
      return items.slice(0, limit);
    },
  });
  return builder(documents);
}
