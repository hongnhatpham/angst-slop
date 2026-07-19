import {
  AGENT_READ_LIMITS,
  AGENT_READ_RESOURCES,
  AGENT_READ_STATUSES,
  type AgentReadResource,
} from "./agent-read";
import { AGENT_SESSION_LIMITS, AGENT_SCOPES } from "./agent-session";
import {
  DEVICE_CREATE_ERROR_CODES,
  DEVICE_POLL_ERROR_CODES,
} from "./agent-device-http";

export const AGENT_API_VERSION = "v1";
export const AGENT_API_PREFIX = `/api/agent/${AGENT_API_VERSION}`;

export const AGENT_API_ERRORS = {
  AUTH_REQUIRED: 401,
  INVALID_AGENT_SESSION: 401,
  AGENT_SESSION_REVOKED: 401,
  AGENT_SESSION_EXPIRED: 401,
  AGENT_SESSION_NOT_FOUND: 401,
  INVALID_DEVICE_SECRET: 401,
  HOST_MISMATCH: 400,
  AUTHOR_REQUIRED: 403,
  INSUFFICIENT_SCOPE: 403,
  DEVICE_REQUEST_DENIED: 403,
  CROSS_SITE_REQUEST: 403,
  NOT_FOUND: 403,
  RESOURCE_NOT_FOUND: 404,
  INVALID_RESOURCE: 422,
  INVALID_RESOURCE_ID: 422,
  INVALID_QUERY: 422,
  INVALID_LIMIT: 422,
  INVALID_CURSOR: 422,
  INVALID_SEARCH: 422,
  SEARCH_TOO_LONG: 422,
  INVALID_STATUS: 422,
  INVALID_TAXONOMY_KIND: 422,
  REQUEST_TOO_LARGE: 413,
  RESPONSE_TOO_LARGE: 413,
  CHAPTER_PROSE_LIMIT_EXCEEDED: 413,
  JSON_REQUIRED: 415,
  DEVICE_SECRET_COLLISION: 409,
  HUMAN_CODE_COLLISION: 409,
  DEVICE_REQUEST_EXPIRED: 410,
  SLOW_DOWN: 429,
  POLL_LIMIT_EXCEEDED: 429,
  RATE_LIMITED: 429,
  INVALID_JSON: 400,
  INVALID_JSON_BODY: 422,
  UNKNOWN_FIELD: 422,
  INVALID_AGENT_LABEL: 422,
  INVALID_SCOPES: 422,
  INVALID_SESSION_EXPIRY: 422,
  INTERNAL_ERROR: 500,
  CMS_NOT_CONFIGURED: 503,
  CONVEX_TOKEN_UNAVAILABLE: 503,
  AGENT_SESSIONS_NOT_CONFIGURED: 503,
  PENDING_REQUEST_LIMIT: 503,
} as const;

const nullableString = { type: ["string", "null"] } as const;
const nullableInteger = { type: ["integer", "null"] } as const;
const identifier = { type: "string", minLength: 1 } as const;
const revision = { type: "integer", minimum: 0 } as const;

/** JSON Schema 2020-12 definitions embedded verbatim in OpenAPI 3.1. */
export const agentApiSchemas = {
  Error: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["error"],
    properties: {
      error: {
        type: "object",
        additionalProperties: false,
        required: ["code"],
        properties: {
          code: { type: "string", enum: Object.keys(AGENT_API_ERRORS) },
          message: { type: "string" },
        },
      },
    },
  },
  Page: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["limit", "cursor", "count", "hasMore"],
    properties: {
      limit: { type: "integer", minimum: 1, maximum: AGENT_READ_LIMITS.maxPageSize },
      cursor: { type: "integer", minimum: 0 },
      nextCursor: nullableString,
      count: { type: "integer", minimum: 0 },
      hasMore: { type: "boolean" },
    },
  },
  Taxonomy: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["id", "revision", "kind", "name", "slug", "storyIds", "createdAt", "updatedAt"],
    properties: {
      id: identifier,
      revision,
      kind: { enum: ["genre", "trope", "warning"] },
      name: { type: "string" },
      slug: { type: "string" },
      description: nullableString,
      authorNote: nullableString,
      storyIds: { type: "array", items: identifier },
      relatedCount: { type: "integer", minimum: 0 },
      relationshipsTruncated: { type: "boolean" },
      createdAt: { type: "integer" },
      updatedAt: { type: "integer" },
    },
  },
  Series: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["id", "revision", "title", "slug", "status", "storyIds", "createdAt", "updatedAt"],
    properties: {
      id: identifier,
      revision,
      title: { type: "string" },
      slug: { type: "string" },
      description: nullableString,
      status: { enum: ["draft", "published", "hidden", "archived"] },
      sortOrder: nullableInteger,
      storyIds: { type: "array", items: identifier },
      relatedCount: { type: "integer", minimum: 0 },
      relationshipsTruncated: { type: "boolean" },
      createdAt: { type: "integer" },
      updatedAt: { type: "integer" },
    },
  },
  Story: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["id", "revision", "title", "slug", "synopsis", "status", "featured", "tagIds", "warningTagIds", "chapterIds", "createdAt", "updatedAt"],
    properties: {
      id: identifier,
      revision,
      seriesId: nullableString,
      title: { type: "string" },
      slug: { type: "string" },
      subtitle: nullableString,
      synopsis: { type: "string" },
      status: { enum: ["draft", "ongoing", "completed", "hidden", "archived"] },
      featured: { type: "boolean" },
      tagIds: { type: "array", items: identifier },
      warningTagIds: { type: "array", items: identifier },
      chapterIds: { type: "array", items: identifier },
      sortOrder: nullableInteger,
      publishedAt: nullableInteger,
      latestPublishedAt: nullableInteger,
      relatedCount: { type: "integer", minimum: 0 },
      relationshipsTruncated: { type: "boolean" },
      createdAt: { type: "integer" },
      updatedAt: { type: "integer" },
    },
  },
  Chapter: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["id", "revision", "storyId", "title", "slug", "status", "sortOrder", "createdAt", "updatedAt"],
    properties: {
      id: identifier,
      revision,
      storyId: identifier,
      title: { type: "string" },
      slug: { type: "string" },
      summary: nullableString,
      status: { enum: ["draft", "scheduled", "published", "hidden", "archived"] },
      sortOrder: { type: "number" },
      wordCount: nullableInteger,
      scheduledFor: nullableInteger,
      publishedAt: nullableInteger,
      bodyMarkdown: {
        type: "string",
        maxLength: AGENT_READ_LIMITS.maxMarkdownBytes,
        description: `Reversible Markdown bounded to ${AGENT_READ_LIMITS.maxMarkdownBytes} UTF-8 bytes; maxLength is an additional character bound.`,
      },
      createdAt: { type: "integer" },
      updatedAt: { type: "integer" },
    },
  },
  DeviceRequestInput: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["agentLabel"],
    properties: {
      agentLabel: { type: "string", minLength: 1, maxLength: AGENT_SESSION_LIMITS.maxAgentLabelLength },
      scopes: {
        type: "array",
        minItems: 1,
        uniqueItems: true,
        items: { enum: AGENT_SCOPES },
        contains: { const: "content:read" },
        minContains: 1,
      },
      expiresInSeconds: {
        type: "integer",
        minimum: AGENT_SESSION_LIMITS.minSessionSeconds,
        maximum: AGENT_SESSION_LIMITS.maxSessionSeconds,
      },
    },
    allOf: [{
      if: {
        required: ["scopes"],
        properties: { scopes: { contains: { const: "publish" } } },
      },
      then: {
        properties: {
          scopes: { contains: { const: "content:write" }, minContains: 1 },
        },
      },
    }],
  },
  DevicePollInput: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["deviceSecret"],
    properties: {
      deviceSecret: { type: "string", pattern: "^as_[A-Za-z0-9_-]{43}$" },
    },
  },
  DeviceAuthorizationCreated: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["deviceSecret", "userCode", "verificationUri", "expiresAt", "expiresIn", "interval"],
    properties: {
      deviceSecret: { type: "string", pattern: "^as_[A-Za-z0-9_-]{43}$" },
      userCode: { type: "string", pattern: "^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$" },
      verificationUri: { type: "string", format: "uri" },
      expiresAt: { type: "integer" },
      expiresIn: { type: "integer", minimum: 0 },
      interval: { type: "integer", minimum: 1 },
    },
  },
  DevicePollPending: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["status", "expiresAt", "intervalMs"],
    properties: {
      status: { const: "pending" },
      expiresAt: { type: "integer" },
      intervalMs: { type: "integer", minimum: 1 },
    },
  },
  DevicePollApproved: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["status", "sessionId", "agentLabel", "scopes", "expiresAt"],
    properties: {
      status: { const: "approved" },
      sessionId: identifier,
      agentLabel: { type: "string" },
      scopes: { type: "array", minItems: 1, uniqueItems: true, items: { enum: AGENT_SCOPES } },
      expiresAt: { type: "integer" },
    },
  },
} as const;

const listParameters = [
  { name: "search", in: "query", schema: { type: "string", maxLength: AGENT_READ_LIMITS.maxSearchLength } },
  { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: AGENT_READ_LIMITS.maxPageSize } },
  { name: "cursor", in: "query", schema: { type: "integer", minimum: 0, maximum: AGENT_READ_LIMITS.maxCursorOffset } },
] as const;

function listParametersFor(resource: AgentReadResource) {
  const parameters: unknown[] = [...listParameters];
  if (resource === "taxonomy") {
    parameters.push({
      name: "kind",
      in: "query",
      schema: { type: "string", enum: ["genre", "trope", "warning"] },
    });
  }
  if (resource !== "taxonomy") {
    parameters.push({
      name: "status",
      in: "query",
      schema: { type: "string", enum: AGENT_READ_STATUSES[resource] },
    });
  }
  if (resource === "stories") {
    parameters.push(
      { name: "seriesId", in: "query", schema: identifier },
      { name: "tagId", in: "query", schema: identifier },
    );
  }
  if (resource === "chapters") {
    parameters.push({ name: "storyId", in: "query", schema: identifier });
  }
  return parameters;
}

export type AgentApiRuntime = "author-cookie" | "delegated";

export function openApiDocument(servers: AgentApiServers, runtime: AgentApiRuntime) {
  const paths: Record<string, unknown> = {
    "/contract": {
      get: {
        operationId: "getContract",
        summary: "Discover capabilities, limits, authentication, servers, and errors",
        security: [],
        responses: { "200": { description: "Capability contract" } },
      },
    },
    "/openapi.json": {
      get: {
        operationId: "getOpenApi",
        summary: "Fetch the canonical OpenAPI and JSON Schema contract",
        security: [],
        responses: { "200": { description: "OpenAPI 3.1.1 document" } },
      },
    },
  };
  if (runtime === "delegated") {
    paths["/device/requests"] = {
      post: {
        operationId: "createDeviceRequest",
        summary: "Begin delegated device authorization on the delegated server",
        security: [],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/DeviceRequestInput" } } },
        },
        responses: {
          "201": successResponse(
            "Device secret, short human code, verification URL, expiry, and polling interval",
            "DeviceAuthorizationCreated",
          ),
          ...deviceErrorResponses(DEVICE_CREATE_ERROR_CODES),
        },
      },
    };
    paths["/device/poll"] = {
      post: {
        operationId: "pollDeviceRequest",
        summary: "Poll device authorization with the same opaque device secret",
        security: [],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/DevicePollInput" } } },
        },
        responses: {
          "200": {
            description: "Pending or approved delegated session",
            content: {
              "application/json": {
                schema: {
                  oneOf: [
                    { $ref: "#/components/schemas/DevicePollPending" },
                    { $ref: "#/components/schemas/DevicePollApproved" },
                  ],
                  discriminator: { propertyName: "status" },
                },
              },
            },
          },
          ...deviceErrorResponses(DEVICE_POLL_ERROR_CODES, {
            "403": "Device request denied or delegated author is no longer allowed",
          }),
        },
      },
    };
  }
  const readSecurity = runtime === "author-cookie"
    ? [{ clerkCookie: [] }]
    : [{ agentBearer: [] }];
  for (const resource of AGENT_READ_RESOURCES) {
    const schema = resource === "taxonomy"
      ? "Taxonomy"
      : resource === "series" ? "Series" : resource === "stories" ? "Story" : "Chapter";
    paths[`/${resource}`] = {
      get: {
        operationId: `list${schema}`,
        summary: `List or search ${resource}`,
        security: readSecurity,
        parameters: listParametersFor(resource),
        responses: readResponses(schema, true),
      },
    };
    paths[`/${resource}/{id}`] = {
      get: {
        operationId: `get${schema}`,
        summary: `Fetch one ${resource} record by stable ID`,
        security: readSecurity,
        parameters: [{ name: "id", in: "path", required: true, schema: identifier }],
        responses: readResponses(schema, false),
      },
    };
  }
  return {
    openapi: "3.1.1",
    info: {
      title: "Haunted Letterbox Agent API",
      version: "1.0.0",
      description: "Read-only Phase 3 editorial API. Commands, packages, publishing, media, comments, and social administration are not exposed.",
    },
    servers: runtime === "author-cookie"
      ? [{ url: servers.cookieBaseUrl, description: "Author Clerk cookie session" }]
      : [{ url: servers.delegatedBaseUrl, description: "Delegated bearer agent session (Convex HTTP actions)" }],
    "x-agent-runtime": runtime,
    paths,
    components: {
      securitySchemes: runtime === "author-cookie"
        ? {
            clerkCookie: { type: "apiKey", in: "cookie", name: "__session", description: "Existing signed-in Clerk author session on the site server." },
          }
        : {
            agentBearer: { type: "http", scheme: "bearer", bearerFormat: "opaque-device-secret", description: "Short-lived approved device/session secret on the Convex HTTP-action server." },
          },
      schemas: agentApiSchemas,
    },
  } as const;
}

export type AgentApiServers = { cookieBaseUrl: string; delegatedBaseUrl: string };

export function agentCapabilities(servers: AgentApiServers) {
  return {
    apiVersion: AGENT_API_VERSION,
    contract: {
      authorCookie: `${servers.cookieBaseUrl}/contract`,
      delegated: `${servers.delegatedBaseUrl}/contract`,
    },
    openapi: {
      authorCookie: `${servers.cookieBaseUrl}/openapi.json`,
      delegated: `${servers.delegatedBaseUrl}/openapi.json`,
    },
    jsonSchema: "OpenAPI components.schemas (JSON Schema 2020-12)",
    servers: {
      authorCookie: {
        url: servers.cookieBaseUrl,
        authentication: "Existing signed-in Clerk author cookie plus current author allowlist",
        scopes: ["content:read"],
        operations: ["discovery", "editorialReads"],
      },
      delegated: {
        url: servers.delegatedBaseUrl,
        authentication: "Authorization: Bearer <approved opaque device/session secret>",
        scopes: ["content:read"],
        operations: ["discovery", "deviceAuthorization", "editorialReads"],
        device: {
          create: `${servers.delegatedBaseUrl}/device/requests`,
          poll: `${servers.delegatedBaseUrl}/device/poll`,
        },
      },
    },
    capabilities: {
      reads: [...AGENT_READ_RESOURCES],
      taxonomyKinds: ["genre", "trope", "warning"],
      chapterDetailIncludes: "Markdown prose",
      writes: false,
      commands: false,
      packages: false,
      publishing: false,
      excluded: ["media", "comments", "socialAccounts", "arbitraryTables"],
    },
    scopes: [...AGENT_SCOPES],
    limits: {
      ...AGENT_READ_LIMITS,
      deviceRequestBytes: AGENT_SESSION_LIMITS.maxBodyBytes,
    },
    identity: {
      ids: "Stable Convex record IDs; slugs are mutable labels and never write identity",
      revisions: "Non-negative aggregate revisions; missing legacy revisions project as 0",
    },
    errors: Object.entries(AGENT_API_ERRORS).map(([code, status]) => ({ code, status })),
  } as const;
}

function readResponses(schema: string, list: boolean) {
  const contentSchema = list
    ? {
        type: "object",
        required: ["resource", "items", "page"],
        properties: {
          resource: { type: "string" },
          items: { type: "array", items: { $ref: `#/components/schemas/${schema}` } },
          page: { $ref: "#/components/schemas/Page" },
        },
      }
    : {
        type: "object",
        required: ["resource", "item"],
        properties: {
          resource: { type: "string" },
          item: { $ref: `#/components/schemas/${schema}` },
        },
      };
  return {
    "200": { description: "Successful bounded read", content: { "application/json": { schema: contentSchema } } },
    "401": errorResponse("Missing, invalid, expired, or revoked authentication"),
    "403": errorResponse("Author no longer allowed or content:read missing"),
    "404": errorResponse("Stable ID not found"),
    "413": errorResponse("Request or response bound exceeded"),
    "422": errorResponse("Invalid resource-specific query"),
    "500": errorResponse("Internal error"),
    "503": errorResponse("Authentication backend not configured"),
  };
}

function errorResponse(description: string) {
  return {
    description,
    content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
  };
}

function successResponse(description: string, schema: keyof typeof agentApiSchemas) {
  return {
    description,
    content: {
      "application/json": { schema: { $ref: `#/components/schemas/${schema}` } },
    },
  };
}

function deviceErrorResponses(
  mapping: Record<string, readonly string[]>,
  descriptions: Record<string, string> = {},
) {
  return Object.fromEntries(Object.entries(mapping).map(([status, codes]) => [
    status,
    {
      description: descriptions[status] ?? `Device endpoint error (${status})`,
      content: {
        "application/json": {
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["error"],
            properties: {
              error: {
                type: "object",
                additionalProperties: false,
                required: ["code"],
                properties: { code: { type: "string", enum: codes } },
              },
            },
          },
        },
      },
    },
  ]));
}
