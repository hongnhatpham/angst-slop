import { describe, expect, it } from "vitest";
import {
  AGENT_API_ERRORS,
  agentApiSchemas,
  agentCapabilities,
  agentApiStatusForCode,
  openApiDocument,
} from "./agent-api-contract";
import { AGENT_READ_FILTERS, AGENT_READ_RESOURCES, AGENT_READ_STATUSES } from "./agent-read";
import {
  agentDeviceHttpStatusForCode,
  DEVICE_CREATE_ERROR_CODES,
  DEVICE_POLL_ERROR_CODES,
} from "./agent-device-http";

const servers = {
  cookieBaseUrl: "https://site.test/api/agent/v1",
  delegatedBaseUrl: "https://deployment.convex.site/api/agent/v1",
};

describe("canonical agent API contract", () => {
  it("publishes OpenAPI 3.1 with embedded JSON Schema 2020-12", () => {
    const document = openApiDocument(servers, "author-cookie");
    expect(document.openapi).toBe("3.1.1");
    expect(document.servers).toEqual([
      expect.objectContaining({ url: servers.cookieBaseUrl }),
    ]);
    expect(document.paths).toHaveProperty("/taxonomy");
    expect(document.paths).toHaveProperty("/chapters/{id}");
    expect(document.paths).toHaveProperty("/commands");
    expect(document.paths).toHaveProperty("/packages/validate");
    expect(document.paths).toHaveProperty("/packages/execute");
    expect(document.paths).toHaveProperty("/packages/stage");
    expect((document.paths["/packages/validate"] as {
      post: { requestBody: { content: Record<string, { schema: unknown }> } };
    }).post.requestBody.content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/AgentContentPackage",
    });
    expect((document.paths["/packages/execute"] as {
      post: { requestBody: { content: Record<string, { schema: unknown }> } };
    }).post.requestBody.content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/AgentExecutePackage",
    });
    expect((document.paths["/packages/stage"] as {
      post: { requestBody: { content: Record<string, { schema: unknown }> } };
    }).post.requestBody.content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/AgentStagePackage",
    });
    expect(agentApiSchemas.Chapter.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(document.components.securitySchemes).toHaveProperty("clerkCookie");
  });

  it("states routine write capabilities, exact identity rules, and deferred exclusions", () => {
    const contract = agentCapabilities(servers, "author-cookie");
    expect(contract.runtime).toBe("author-cookie");
    expect(contract.server).toEqual(contract.servers.authorCookie);
    expect(contract.capabilities.reads).toEqual(["taxonomy", "series", "stories", "chapters"]);
    expect(contract.capabilities).toMatchObject({
      writes: true,
      packages: ["validate", "execute", "stage"],
      publishing: false,
    });
    expect(contract.capabilities.commands).toContain("chapter.reorder");
    expect(contract.capabilities.mcp).toMatchObject({
      available: true,
      transport: "streamable-http",
    });
    expect(contract.capabilities.excluded).toContain("publish");
    expect(contract.capabilities.excluded).not.toContain("mcp");
    expect(contract.capabilities.revert.available).toBe(true);
    expect(contract.capabilities.excluded).not.toContain("revert");
    expect(contract.scopes).toEqual(["content:read", "content:write"]);
    expect(contract.servers.delegated.device.create)
      .toBe("https://deployment.convex.site/api/agent/v1/device/requests");
    expect(contract.identity.ids).toContain("Stable Convex record IDs");
    expect(contract.errors).toContainEqual({ code: "AGENT_SESSION_REVOKED", status: 401 });
  });

  it("selects exactly one active runtime boundary in concise discovery", () => {
    const cookie = agentCapabilities(servers, "author-cookie");
    const delegated = agentCapabilities(servers, "delegated");
    expect(cookie).toMatchObject({
      runtime: "author-cookie",
      server: { url: servers.cookieBaseUrl },
      servers: { directoryOnly: true },
    });
    expect(delegated).toMatchObject({
      runtime: "delegated",
      server: {
        url: servers.delegatedBaseUrl,
        device: { create: `${servers.delegatedBaseUrl}/device/requests` },
      },
      servers: { directoryOnly: true },
    });
  });

  it("keeps every OpenAPI list filter in parity with the parser allowlist", () => {
    const document = openApiDocument(servers, "author-cookie");
    for (const resource of AGENT_READ_RESOURCES) {
      const operation = (document.paths[`/${resource}`] as {
        get: { parameters: { name: string; schema: { enum?: readonly string[] } }[] };
      }).get;
      expect(operation.parameters.map((parameter) => parameter.name).sort())
        .toEqual([...AGENT_READ_FILTERS[resource]].sort());
      if (resource !== "taxonomy") {
        expect(operation.parameters.find((parameter) => parameter.name === "status")?.schema.enum)
          .toEqual(AGENT_READ_STATUSES[resource]);
      }
    }
  });

  it("exposes only active scopes and UTF-8 Markdown bounds", () => {
    expect(agentApiSchemas.DeviceRequestInput.properties.scopes).toMatchObject({
      uniqueItems: true,
      items: { enum: ["content:read", "content:write"] },
      contains: { const: "content:read" },
      minContains: 1,
    });
    expect(agentApiSchemas.Chapter.properties.bodyMarkdown.description).toContain("UTF-8 bytes");
    expect(agentApiSchemas.AgentContentPackage.properties.mode).toEqual({
      enum: ["execute", "stage"],
    });
    expect(agentApiSchemas.AgentContentPackage.properties.operations.maxItems).toBe(25);
    expect(agentApiSchemas.AgentCommandEnvelope.properties.command).toEqual({
      $ref: "#/components/schemas/AgentSingleWriteCommand",
    });
    expect(agentApiSchemas.AgentContentPackage.properties.operations.items.properties.command)
      .toEqual({ $ref: "#/components/schemas/AgentWriteCommand" });
    expect(agentApiSchemas.AgentPackageExecution.properties.result.properties.sourceMode)
      .toEqual({ enum: ["execute", "stage"] });
    expect(agentApiSchemas.AgentPackageStaged.properties).toMatchObject({
      status: { const: "validated" },
      mode: { const: "stage" },
      replayed: { type: "boolean" },
    });
  });

  it("documents every reachable cookie-read guard error with its status", () => {
    expect(AGENT_API_ERRORS).toMatchObject({
      HOST_MISMATCH: 400,
      CROSS_SITE_REQUEST: 403,
      NOT_FOUND: 403,
      CONVEX_TOKEN_UNAVAILABLE: 503,
    });
  });

  it("separates cookie and delegated runtime servers, authentication, and routes", () => {
    const cookie = openApiDocument(servers, "author-cookie");
    const delegated = openApiDocument(servers, "delegated");
    expect(cookie["x-agent-runtime"]).toBe("author-cookie");
    expect(cookie.servers).toEqual([expect.objectContaining({ url: servers.cookieBaseUrl })]);
    expect(cookie.paths).not.toHaveProperty("/device/requests");
    expect((cookie.paths["/stories"] as { get: { security: unknown } }).get.security)
      .toEqual([{ clerkCookie: [] }]);
    expect(cookie.components.securitySchemes).toHaveProperty("clerkCookie");
    expect(cookie.components.securitySchemes).not.toHaveProperty("agentBearer");
    expect((cookie.paths["/commands"] as { post: { security: unknown } }).post.security)
      .toEqual([{ clerkCookie: [] }]);

    expect(delegated["x-agent-runtime"]).toBe("delegated");
    expect(delegated.servers).toEqual([expect.objectContaining({ url: servers.delegatedBaseUrl })]);
    expect(delegated.paths).toHaveProperty("/device/requests");
    expect((delegated.paths["/stories"] as { get: { security: unknown } }).get.security)
      .toEqual([{ agentBearer: [] }]);
    expect(delegated.components.securitySchemes).toHaveProperty("agentBearer");
    expect(delegated.components.securitySchemes).not.toHaveProperty("clerkCookie");
    expect((delegated.paths["/packages/execute"] as { post: { security: unknown } }).post.security)
      .toEqual([{ agentBearer: [] }]);
  });

  it("schemas execute-only write requests and exact success bodies", () => {
    const delegated = openApiDocument(servers, "delegated");
    const command = (delegated.paths["/commands"] as {
      post: { requestBody: { content: Record<string, { schema: unknown }> }; responses: Record<string, unknown> };
    }).post;
    const validate = (delegated.paths["/packages/validate"] as {
      post: { requestBody: { content: Record<string, { schema: unknown }> }; responses: Record<string, unknown> };
    }).post;
    expect(command.requestBody.content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/AgentCommandEnvelope",
    });
    expect(validate.requestBody.content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/AgentContentPackage",
    });
    expect((command.responses["200"] as { content: Record<string, { schema: unknown }> })
      .content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/AgentCommandExecution",
    });
    expect(agentApiSchemas.AgentPackageValidation.required).toEqual([
      "valid", "mode", "operationCount", "operationIds",
    ]);
    expect(agentApiSchemas.AgentPackageExecution.properties.result.properties.mode)
      .toEqual({ const: "execute" });
  });

  it("keeps write error code enums in parity with stable status mapping", () => {
    for (const runtime of ["author-cookie", "delegated"] as const) {
      const document = openApiDocument(servers, runtime);
      const responses = (document.paths["/commands"] as {
        post: { responses: Record<string, { content?: Record<string, { schema: unknown }> }> };
      }).post.responses;
      for (const [status, response] of Object.entries(responses)) {
        if (status === "200") continue;
        const schema = response.content?.["application/json"].schema as {
          properties: { error: { properties: { code: { enum: string[] } } } };
        };
        for (const code of schema.properties.error.properties.code.enum) {
          expect(agentApiStatusForCode(code)).toBe(Number(status));
        }
      }
    }
    const cookie = openApiDocument(servers, "author-cookie");
    const delegated = openApiDocument(servers, "delegated");
    const cookieText = JSON.stringify(cookie.paths["/commands"]);
    const delegatedText = JSON.stringify(delegated.paths["/commands"]);
    expect(cookieText).toContain("ORIGIN_REQUIRED");
    expect(cookieText).not.toContain("INVALID_AGENT_SESSION");
    expect(delegatedText).toContain("INVALID_AGENT_SESSION");
    expect(delegatedText).not.toContain("ORIGIN_REQUIRED");
  });

  it("documents author request guards on latest-task reads", () => {
    const cookie = openApiDocument(servers, "author-cookie");
    const latest = JSON.stringify(cookie.paths["/agent-tasks/latest"]);
    expect(latest).toContain("HOST_MISMATCH");
    expect(latest).toContain("CROSS_SITE_REQUEST");
  });

  it("documents every reachable device endpoint response status", () => {
    const delegated = openApiDocument(servers, "delegated");
    const requestResponses = (delegated.paths["/device/requests"] as {
      post: { responses: Record<string, unknown> };
    }).post.responses;
    const pollResponses = (delegated.paths["/device/poll"] as {
      post: { responses: Record<string, unknown> };
    }).post.responses;
    expect(Object.keys(requestResponses).sort())
      .toEqual(["201", "400", "409", "413", "415", "422", "429", "500", "503"]);
    expect(Object.keys(pollResponses).sort())
      .toEqual(["200", "400", "401", "403", "410", "413", "415", "422", "429", "500", "503"]);
    expect(AGENT_API_ERRORS).toMatchObject({
      AGENT_SESSION_EXPIRED: 401,
      AGENT_SESSION_NOT_FOUND: 401,
      DEVICE_REQUEST_EXPIRED: 410,
    });
  });

  it("schemas exact device success bodies and poll discriminants", () => {
    const delegated = openApiDocument(servers, "delegated");
    const create = (delegated.paths["/device/requests"] as {
      post: { responses: Record<string, { content?: Record<string, { schema: unknown }> }> };
    }).post.responses;
    const poll = (delegated.paths["/device/poll"] as {
      post: { responses: Record<string, { content?: Record<string, { schema: unknown }> }> };
    }).post.responses;
    expect(create["201"].content?.["application/json"].schema).toEqual({
      $ref: "#/components/schemas/DeviceAuthorizationCreated",
    });
    expect(agentApiSchemas.DeviceAuthorizationCreated.required).toEqual([
      "deviceSecret", "userCode", "verificationUri", "expiresAt", "expiresIn", "interval",
    ]);
    expect(poll["200"].content?.["application/json"].schema).toMatchObject({
      discriminator: { propertyName: "status" },
      oneOf: [
        { $ref: "#/components/schemas/DevicePollPending" },
        { $ref: "#/components/schemas/DevicePollApproved" },
      ],
    });
    expect(agentApiSchemas.DevicePollPending.properties.status).toEqual({ const: "pending" });
    expect(agentApiSchemas.DevicePollApproved.properties.status).toEqual({ const: "approved" });
  });

  it("keeps each device status code enum in parity with the runtime mapper", () => {
    const delegated = openApiDocument(servers, "delegated");
    for (const [path, mapping] of [
      ["/device/requests", DEVICE_CREATE_ERROR_CODES],
      ["/device/poll", DEVICE_POLL_ERROR_CODES],
    ] as const) {
      const responses = (delegated.paths[path] as {
        post: { responses: Record<string, { content?: Record<string, { schema: unknown }> }> };
      }).post.responses;
      for (const [status, codes] of Object.entries(mapping)) {
        const schema = responses[status].content?.["application/json"].schema as {
          properties: { error: { properties: { code: { enum: readonly string[] } } } };
        };
        expect(schema.properties.error.properties.code.enum).toEqual(codes);
        for (const code of codes) {
          expect(agentDeviceHttpStatusForCode(code)).toBe(Number(status));
        }
      }
    }
    const poll403 = (delegated.paths["/device/poll"] as {
      post: { responses: Record<string, { description: string }> };
    }).post.responses["403"];
    expect(poll403.description).toContain("author is no longer allowed");
    expect(agentDeviceHttpStatusForCode("AUTHOR_REQUIRED")).toBe(403);
  });
});
