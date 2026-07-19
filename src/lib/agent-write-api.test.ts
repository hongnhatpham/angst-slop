import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  mutation: vi.fn(),
}));

vi.mock("./admin-api", async (importOriginal) => ({
  ...await importOriginal<typeof import("./admin-api")>(),
  authorizeAdminApi: mocks.authorize,
}));

import { handleAuthorAgentWrite } from "./agent-write-api";

const IDEMPOTENCY_KEY = "123e4567-e89b-42d3-a456-426614174000";

function writeRequest(body: unknown) {
  return new Request("https://site.test/api/agent/v1/commands", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://site.test",
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify(body),
  });
}

function commandEnvelope() {
  return {
    schemaVersion: 1,
    label: " Create a series ",
    idempotencyKey: IDEMPOTENCY_KEY,
    command: {
      type: "series.create",
      input: { title: " Series ", slug: "series" },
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

function normalizedPackageEnvelope(mode = "execute") {
  const value = packageEnvelope(mode);
  return {
    ...value,
    operations: value.operations.map((operation) => ({ ...operation, dependsOn: [] })),
  };
}

describe("author-cookie agent write API", () => {
  beforeEach(() => {
    mocks.authorize.mockReset();
    mocks.mutation.mockReset();
    mocks.authorize.mockResolvedValue({
      ok: true,
      convex: { mutation: mocks.mutation },
    });
    mocks.mutation.mockResolvedValue({ agentTaskId: "task-1", replayed: false, result: {} });
  });

  it("uses the signed-in write guard and forwards a normalized command", async () => {
    const request = writeRequest(commandEnvelope());
    const response = await handleAuthorAgentWrite(request, "command");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    expect(mocks.authorize).toHaveBeenCalledWith(request, { write: true });
    expect(mocks.mutation).toHaveBeenCalledWith(expect.anything(), {
      request: {
        ...commandEnvelope(),
        label: "Create a series",
        command: {
          type: "series.create",
          input: { title: "Series", slug: "series" },
        },
      },
    });
  });

  it.each(["package-validate", "package-execute"] as const)(
    "forwards an execute-only package through %s",
    async (endpoint) => {
      const response = await handleAuthorAgentWrite(writeRequest(packageEnvelope()), endpoint);
      expect(response.status).toBe(200);
      expect(mocks.mutation).toHaveBeenCalledWith(expect.anything(), {
        request: normalizedPackageEnvelope(),
      });
    },
  );

  it("validates either mode, enforces execute/stage endpoints, and forwards stage", async () => {
    const validated = await handleAuthorAgentWrite(
      writeRequest(packageEnvelope("stage")),
      "package-validate",
    );
    expect(validated.status).toBe(200);
    expect(mocks.mutation).toHaveBeenLastCalledWith(expect.anything(), {
      request: normalizedPackageEnvelope("stage"),
    });

    const staged = await handleAuthorAgentWrite(
      writeRequest(packageEnvelope("stage")),
      "package-stage",
    );
    expect(staged.status).toBe(200);

    const wrongExecute = await handleAuthorAgentWrite(
      writeRequest(packageEnvelope("stage")),
      "package-execute",
    );
    expect(wrongExecute.status).toBe(422);
    const wrongStage = await handleAuthorAgentWrite(
      writeRequest(packageEnvelope("execute")),
      "package-stage",
    );
    expect(wrongStage.status).toBe(422);
  });

  it("maps contract, conflict, and malformed JSON errors without leaking details", async () => {
    const invalid = await handleAuthorAgentWrite(writeRequest({ arbitrary: true }), "command");
    expect(invalid.status).toBe(422);
    await expect(invalid.json()).resolves.toEqual({ error: { code: "UNKNOWN_FIELD" } });

    mocks.mutation.mockRejectedValueOnce(new Error("REVISION_CONFLICT: current revision changed."));
    const conflict = await handleAuthorAgentWrite(writeRequest(commandEnvelope()), "command");
    expect(conflict.status).toBe(409);
    await expect(conflict.json()).resolves.toEqual({ error: { code: "REVISION_CONFLICT" } });

    const malformed = new Request("https://site.test/api/agent/v1/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    const malformedResponse = await handleAuthorAgentWrite(malformed, "command");
    expect(malformedResponse.status).toBe(400);
    await expect(malformedResponse.json()).resolves.toEqual({ error: { code: "INVALID_JSON" } });
  });
});
