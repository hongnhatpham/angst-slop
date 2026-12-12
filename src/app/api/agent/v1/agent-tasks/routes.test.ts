import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  latest: vi.fn(),
  revert: vi.fn(),
}));

vi.mock("@/lib/agent-revert-api", () => ({
  handleLatestAgentTaskForAuthor: mocks.latest,
  handleRevertLatestAgentTaskForAuthor: mocks.revert,
}));

import { GET } from "./latest/route";
import { POST } from "./latest/revert/route";

describe("author-cookie latest AI task routes", () => {
  beforeEach(() => {
    mocks.latest.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
    mocks.revert.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
  });

  it("forwards latest-task inspection to the authenticated handler", async () => {
    const request = new Request("https://site.test/api/agent/v1/agent-tasks/latest");
    expect((await GET(request)).status).toBe(200);
    expect(mocks.latest).toHaveBeenCalledWith(request);
  });

  it("forwards only the latest-task revert action", async () => {
    const request = new Request(
      "https://site.test/api/agent/v1/agent-tasks/latest/revert",
      { method: "POST" },
    );
    expect((await POST(request)).status).toBe(200);
    expect(mocks.revert).toHaveBeenCalledWith(request);
  });
});
