import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleDelegatedRevert } from "../../convex/agentRevertHttp";

const DEVICE_SECRET = `as_${"R".repeat(43)}`;
const PEPPER = "latest-task-revert-test-pepper-over-thirty-two-characters";
const originalPepper = process.env.AGENT_SESSION_DIGEST_PEPPER;

describe("delegated latest-task recovery HTTP edge", () => {
  const runQuery = vi.fn();
  const runMutation = vi.fn();
  const ctx = { runQuery, runMutation } as Parameters<typeof handleDelegatedRevert>[0];

  beforeEach(() => {
    process.env.AGENT_SESSION_DIGEST_PEPPER = PEPPER;
    runQuery.mockReset();
    runMutation.mockReset();
    runQuery.mockResolvedValue({ agentTaskId: "task-1", canRevert: true });
    runMutation.mockResolvedValue({ agentTaskId: "task-1", status: "reverted" });
  });

  afterEach(() => {
    if (originalPepper === undefined) delete process.env.AGENT_SESSION_DIGEST_PEPPER;
    else process.env.AGENT_SESSION_DIGEST_PEPPER = originalPepper;
  });

  it("reads the newest task using only the bearer digest", async () => {
    const response = await handleDelegatedRevert(ctx, request("GET"), "latest");
    expect(response.status).toBe(200);
    expect(runQuery).toHaveBeenCalledWith(expect.anything(), {
      deviceDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
    });
    expect(JSON.stringify(runQuery.mock.calls)).not.toContain(DEVICE_SECRET);
  });

  it("requires an exact empty JSON body and delegates the atomic revert", async () => {
    const response = await handleDelegatedRevert(ctx, request("POST", {}), "revert");
    expect(response.status).toBe(200);
    expect(runMutation).toHaveBeenCalledWith(expect.anything(), {
      deviceDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
    });

    const unknown = await handleDelegatedRevert(
      ctx,
      request("POST", { taskId: "older-task" }),
      "revert",
    );
    expect(unknown.status).toBe(422);
    await expect(unknown.json()).resolves.toEqual({ error: { code: "UNKNOWN_FIELD" } });
  });

  it("maps drift or already-reverted state to a stable conflict", async () => {
    runMutation.mockRejectedValue(new Error("REVERT_CONFLICT: private drift detail"));
    const response = await handleDelegatedRevert(ctx, request("POST", {}), "revert");
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: { code: "REVERT_CONFLICT" } });
  });

  it("rejects missing authentication and non-JSON writes", async () => {
    const missing = new Request("https://deployment.convex.site/api/agent/v1/agent-tasks/latest");
    expect((await handleDelegatedRevert(ctx, missing, "latest")).status).toBe(401);

    const nonJson = new Request(
      "https://deployment.convex.site/api/agent/v1/agent-tasks/latest/revert",
      {
        method: "POST",
        headers: { authorization: `Bearer ${DEVICE_SECRET}`, "content-type": "text/plain" },
        body: "{}",
      },
    );
    expect((await handleDelegatedRevert(ctx, nonJson, "revert")).status).toBe(415);
  });
});

function request(method: "GET" | "POST", body?: unknown) {
  return new Request(
    `https://deployment.convex.site/api/agent/v1/agent-tasks/latest${method === "POST" ? "/revert" : ""}`,
    {
      method,
      headers: {
        authorization: `Bearer ${DEVICE_SECRET}`,
        ...(method === "POST" ? { "content-type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
    },
  );
}
