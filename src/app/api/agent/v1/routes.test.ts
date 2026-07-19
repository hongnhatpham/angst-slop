import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  query: vi.fn(),
}));

vi.mock("@/lib/admin-api", () => ({
  authorizeAdminApi: mocks.authorize,
}));

import { GET as getContract } from "./contract/route";
import { GET as getOpenApi } from "./openapi.json/route";
import { GET as listStories } from "./stories/route";
import { GET as getChapter } from "./chapters/[id]/route";

const origin = "https://site.test";

describe("author-cookie agent read routes", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://example-deployment.convex.cloud";
    mocks.query.mockReset();
    mocks.authorize.mockReset();
    mocks.authorize.mockResolvedValue({
      ok: true,
      convex: { query: mocks.query },
    });
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
  });

  it("serves unauthenticated contract discovery with private no-store headers", async () => {
    const response = getContract(new Request(`${origin}/api/agent/v1/contract`));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    const body = await response.json();
    expect(body.runtime).toBe("author-cookie");
    expect(body.server.url).toBe(`${origin}/api/agent/v1`);
    expect(body.servers.authorCookie.url).toBe(`${origin}/api/agent/v1`);
    expect(body.servers.delegated.url)
      .toBe("https://example-deployment.convex.site/api/agent/v1");
    expect(mocks.authorize).not.toHaveBeenCalled();
  });

  it("serves the canonical OpenAPI document without requiring a session", async () => {
    const response = getOpenApi(new Request(`${origin}/api/agent/v1/openapi.json`));
    const body = await response.json();
    expect(body.openapi).toBe("3.1.1");
    expect(body.paths).toHaveProperty("/chapters/{id}");
    expect(mocks.authorize).not.toHaveBeenCalled();
  });

  it("authorizes and forwards a normalized bounded list request", async () => {
    mocks.query.mockResolvedValue({ resource: "stories", items: [], page: { count: 0 } });
    const response = await listStories(new Request(
      `${origin}/api/agent/v1/stories?search=salt&limit=5&status=ongoing`,
    ));
    expect(response.status).toBe(200);
    expect(mocks.authorize).toHaveBeenCalledOnce();
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), {
      request: {
        resource: "stories",
        search: "salt",
        limit: 5,
        cursor: 0,
        status: "ongoing",
      },
    });
  });

  it("rejects arbitrary queries before authentication and forwards exact detail IDs", async () => {
    const rejected = await listStories(new Request(
      `${origin}/api/agent/v1/stories?table=comments`,
    ));
    expect(rejected.status).toBe(422);
    expect(mocks.authorize).not.toHaveBeenCalled();

    mocks.query.mockResolvedValue({ resource: "chapters", item: { id: "chapter-1" } });
    const accepted = await getChapter(
      new Request(`${origin}/api/agent/v1/chapters/chapter-1`),
      { params: Promise.resolve({ id: "chapter-1" }) },
    );
    expect(accepted.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), {
      request: { resource: "chapters", id: "chapter-1", limit: 25, cursor: 0 },
    });
  });

  it.each([
    ["HOST_MISMATCH", 400],
    ["CROSS_SITE_REQUEST", 403],
    ["NOT_FOUND", 403],
    ["CONVEX_TOKEN_UNAVAILABLE", 503],
  ])("maps reachable cookie-read error %s to %s", async (code, status) => {
    mocks.query.mockRejectedValue(new Error(`${code}: simulated boundary failure.`));
    const response = await listStories(new Request(`${origin}/api/agent/v1/stories`));
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error: { code } });
  });
});
