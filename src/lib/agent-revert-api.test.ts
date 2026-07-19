import { describe, expect, it } from "vitest";
import { AdminApiError, readAdminJson } from "./admin-api";
import { revertError } from "./agent-revert-api";

describe("author-cookie latest-task revert request parity", () => {
  it("requires an actual JSON body", async () => {
    const request = new Request("https://site.test/api/agent/v1/agent-tasks/latest/revert", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    await expect(readAdminJson(request)).rejects.toMatchObject({
      code: "INVALID_JSON",
      status: 400,
    });
  });

  it("preserves stable malformed-body statuses", async () => {
    const invalid = revertError(new AdminApiError("INVALID_JSON", 400));
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toEqual({ error: { code: "INVALID_JSON" } });

    const oversized = revertError(new AdminApiError("REQUEST_TOO_LARGE", 413));
    expect(oversized.status).toBe(413);
    await expect(oversized.json()).resolves.toEqual({ error: { code: "REQUEST_TOO_LARGE" } });
  });
});
