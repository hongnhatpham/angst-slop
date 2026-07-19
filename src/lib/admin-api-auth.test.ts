import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userId: null as string | null,
  email: undefined as string | undefined,
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({
    userId: mocks.userId,
    getToken: async () => "signed-convex-token",
  }),
  currentUser: async () => ({
    primaryEmailAddress: { emailAddress: mocks.email },
  }),
}));

vi.mock("./cms-env", () => ({
  getCmsSetupStatus: () => ({
    ready: true,
    missing: [],
    authorIds: ["author_1"],
    authorEmails: ["author@example.test"],
  }),
}));

vi.mock("./cms-convex-token", () => ({
  issueCmsConvexToken: async () => ({ status: 200, token: "signed-convex-token" }),
}));

vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAuth() {}
  },
}));

import { authorizeAdminApi } from "./admin-api";

describe("admin API author authorization", () => {
  beforeEach(() => {
    mocks.userId = null;
    mocks.email = undefined;
  });

  it("returns 401 for a signed-out request", async () => {
    const result = await authorizeAdminApi(new Request("https://example.test/api/admin/agent-contract"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it("returns 403 for a signed-in non-author", async () => {
    mocks.userId = "other_user";
    mocks.email = "other@example.test";
    const result = await authorizeAdminApi(new Request("https://example.test/api/admin/agent-contract"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
  });

  it("authorizes the configured Clerk subject or email", async () => {
    mocks.userId = "author_1";
    expect((await authorizeAdminApi(new Request("https://example.test/api/admin/agent-contract"))).ok).toBe(true);

    mocks.userId = "email_author";
    mocks.email = "AUTHOR@example.test";
    expect((await authorizeAdminApi(new Request("https://example.test/api/admin/agent-contract"))).ok).toBe(true);
  });
});
