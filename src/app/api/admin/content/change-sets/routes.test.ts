import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({
    userId: "author_1",
    getToken: async () => "signed-convex-token",
  }),
  currentUser: async () => null,
}));

vi.mock("@/lib/cms-env", () => ({
  getCmsSetupStatus: () => ({
    ready: true,
    missing: [],
    authorIds: ["author_1"],
    authorEmails: [],
  }),
}));

vi.mock("@/lib/cms-convex-token", () => ({
  issueCmsConvexToken: async () => ({ status: 200, token: "signed-convex-token" }),
}));

vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAuth() {}
    query = mocks.query;
    mutation = mocks.mutation;
  },
}));

import { GET as getList, POST as create } from "./route";
import { GET as getDetail } from "./[changeSetId]/route";
import { POST as validate } from "./[changeSetId]/validate/route";
import { POST as apply } from "./[changeSetId]/apply/route";

const origin = "https://example.test";
const collection = `${origin}/api/admin/content/change-sets`;

function writeRequest(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: {
      host: "example.test",
      origin,
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify(body),
  });
}

describe("content change-set API routes", () => {
  beforeEach(() => {
    mocks.query.mockReset();
    mocks.mutation.mockReset();
  });

  it("lists, creates, and reads through the author-scoped Convex client", async () => {
    mocks.query.mockResolvedValueOnce([]).mockResolvedValueOnce({ id: "set-1" });
    mocks.mutation.mockResolvedValueOnce({ id: "set-1", status: "draft" });

    expect((await getList(new Request(collection))).status).toBe(200);
    expect((await create(writeRequest(collection, { schemaVersion: 1 }))).status).toBe(201);
    expect((await getDetail(
      new Request(`${collection}/set-1`),
      { params: Promise.resolve({ changeSetId: "set-1" }) },
    )).status).toBe(200);
  });

  it("requires exact validate and apply confirmation bodies", async () => {
    const context = { params: Promise.resolve({ changeSetId: "set-1" }) };
    expect((await validate(writeRequest(`${collection}/set-1/validate`, { extra: true }), context)).status)
      .toBe(422);
    expect((await apply(writeRequest(`${collection}/set-1/apply`, { confirm: false }), context)).status)
      .toBe(422);

    mocks.mutation.mockResolvedValue({ id: "set-1", status: "validated" });
    expect((await validate(writeRequest(`${collection}/set-1/validate`, {}), context)).status).toBe(200);
    expect((await apply(writeRequest(`${collection}/set-1/apply`, { confirm: true }), context)).status).toBe(200);
  });

  it("maps wrapped Convex ID validation failures to a stable client error", async () => {
    mocks.query.mockRejectedValue(new Error(
      "ArgumentValidationError: Object is missing the required field changeSetId",
    ));
    const response = await getDetail(
      new Request(`${collection}/bad-id`),
      { params: Promise.resolve({ changeSetId: "bad-id" }) },
    );
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({ error: { code: "INVALID_CHANGE_SET_ID" } });
  });
});
