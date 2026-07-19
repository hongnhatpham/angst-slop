import { beforeEach, describe, expect, it, vi } from "vitest";

const handle = vi.hoisted(() => vi.fn());

vi.mock("@/lib/agent-write-api", () => ({ handleAuthorAgentWrite: handle }));

import { POST as executeCommand } from "./commands/route";
import { POST as executePackage } from "./packages/execute/route";
import { POST as stagePackage } from "./packages/stage/route";
import { POST as validatePackage } from "./packages/validate/route";

describe("author-cookie agent write routes", () => {
  beforeEach(() => {
    handle.mockReset();
    handle.mockResolvedValue(new Response(null, { status: 200 }));
  });

  it.each([
    [executeCommand, "command"],
    [validatePackage, "package-validate"],
    [executePackage, "package-execute"],
    [stagePackage, "package-stage"],
  ] as const)("forwards the request to the exact %s endpoint", async (route, endpoint) => {
    const request = new Request("https://site.test/api/agent/v1/write", { method: "POST" });
    const response = await route(request);
    expect(response.status).toBe(200);
    expect(handle).toHaveBeenCalledWith(request, endpoint);
  });
});
