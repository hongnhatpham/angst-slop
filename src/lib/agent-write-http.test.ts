import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleDelegatedAgentWrite } from "../../convex/agentWriteHttp";
import { AGENT_WRITE_LIMITS } from "./agent-write";

const IDEMPOTENCY_KEY = "123e4567-e89b-42d3-a456-426614174000";
const DEVICE_SECRET = `as_${"A".repeat(43)}`;
const PEPPER = "phase-four-test-pepper-is-at-least-thirty-two-characters";
const originalPepper = process.env.AGENT_SESSION_DIGEST_PEPPER;

function commandEnvelope() {
  return {
    schemaVersion: 1,
    label: "Create series",
    idempotencyKey: IDEMPOTENCY_KEY,
    command: {
      type: "series.create",
      input: { title: "Series", slug: "series" },
    },
  };
}

function packageEnvelope(mode = "execute") {
  return {
    schemaVersion: 1,
    label: "Package",
    idempotencyKey: IDEMPOTENCY_KEY,
    mode,
    operations: [{
      operationId: "create-series",
      command: {
        type: "series.create",
        input: { title: "Series", slug: "series" },
      },
    }],
  };
}

function delegatedRequest(body: unknown, authorization = `Bearer ${DEVICE_SECRET}`) {
  return new Request("https://deployment.convex.site/api/agent/v1/commands", {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("delegated agent write HTTP edge", () => {
  const runMutation = vi.fn();
  const ctx = { runMutation } as Parameters<typeof handleDelegatedAgentWrite>[0];

  beforeEach(() => {
    process.env.AGENT_SESSION_DIGEST_PEPPER = PEPPER;
    runMutation.mockReset();
    runMutation.mockResolvedValue({ agentTaskId: "task-1", replayed: false, result: {} });
  });

  afterEach(() => {
    if (originalPepper === undefined) delete process.env.AGENT_SESSION_DIGEST_PEPPER;
    else process.env.AGENT_SESSION_DIGEST_PEPPER = originalPepper;
  });

  it("immediately digests a valid bearer and forwards only the digest", async () => {
    const response = await handleDelegatedAgentWrite(
      ctx,
      delegatedRequest(commandEnvelope()),
      "command",
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    expect(runMutation).toHaveBeenCalledWith(expect.anything(), {
      deviceDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
      request: commandEnvelope(),
    });
    expect(JSON.stringify(runMutation.mock.calls[0][1])).not.toContain(DEVICE_SECRET);
  });

  it.each([
    [undefined, "AUTH_REQUIRED"],
    ["Basic credentials", "INVALID_AGENT_SESSION"],
    [`Bearer ${DEVICE_SECRET},extra`, "INVALID_AGENT_SESSION"],
    ["Bearer invalid", "INVALID_AGENT_SESSION"],
  ])("rejects malformed bearer input without running a mutation", async (authorization, code) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (authorization) headers.authorization = authorization;
    const request = new Request("https://deployment.convex.site/api/agent/v1/commands", {
      method: "POST",
      headers,
      body: JSON.stringify(commandEnvelope()),
    });
    const response = await handleDelegatedAgentWrite(ctx, request, "command");
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: { code } });
    expect(runMutation).not.toHaveBeenCalled();
  });

  it("keeps scope enforcement in the internal mutation error boundary", async () => {
    runMutation.mockRejectedValue(new Error("INSUFFICIENT_SCOPE: content:write required."));
    const response = await handleDelegatedAgentWrite(
      ctx,
      delegatedRequest(commandEnvelope()),
      "command",
    );
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: { code: "INSUFFICIENT_SCOPE" } });
  });

  it("requires JSON and enforces both declared and streamed body bounds", async () => {
    const nonJson = new Request("https://deployment.convex.site/api/agent/v1/commands", {
      method: "POST",
      headers: { authorization: `Bearer ${DEVICE_SECRET}`, "content-type": "text/plain" },
      body: "{}",
    });
    expect((await handleDelegatedAgentWrite(ctx, nonJson, "command")).status).toBe(415);

    const declared = new Request("https://deployment.convex.site/api/agent/v1/commands", {
      method: "POST",
      headers: {
        authorization: `Bearer ${DEVICE_SECRET}`,
        "content-type": "application/json",
        "content-length": String(AGENT_WRITE_LIMITS.requestBytes + 1),
      },
      body: "{}",
    });
    expect((await handleDelegatedAgentWrite(ctx, declared, "command")).status).toBe(413);

    const streamed = delegatedRequest({ value: "x".repeat(AGENT_WRITE_LIMITS.requestBytes) });
    const streamedResponse = await handleDelegatedAgentWrite(ctx, streamed, "command");
    expect(streamedResponse.status).toBe(413);
    await expect(streamedResponse.json()).resolves.toEqual({ error: { code: "REQUEST_TOO_LARGE" } });
  });

  it("supports package validation, execution, and staging with exact modes", async () => {
    expect((await handleDelegatedAgentWrite(
      ctx,
      delegatedRequest(packageEnvelope()),
      "package-validate",
    )).status).toBe(200);
    expect((await handleDelegatedAgentWrite(
      ctx,
      delegatedRequest(packageEnvelope()),
      "package-execute",
    )).status).toBe(200);
    expect((await handleDelegatedAgentWrite(
      ctx,
      delegatedRequest(packageEnvelope("stage")),
      "package-validate",
    )).status).toBe(200);
    expect((await handleDelegatedAgentWrite(
      ctx,
      delegatedRequest(packageEnvelope("stage")),
      "package-stage",
    )).status).toBe(200);
    expect((await handleDelegatedAgentWrite(
      ctx,
      delegatedRequest(packageEnvelope("stage")),
      "package-execute",
    )).status).toBe(422);
    expect((await handleDelegatedAgentWrite(
      ctx,
      delegatedRequest(packageEnvelope("execute")),
      "package-stage",
    )).status).toBe(422);
  });
});
