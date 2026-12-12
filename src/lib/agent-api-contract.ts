import {
  AGENT_READ_LIMITS,
  AGENT_READ_RESOURCES,
  AGENT_READ_STATUSES,
  type AgentReadResource,
} from "./agent-read";
import { AGENT_SESSION_LIMITS } from "./agent-session";
import {
  DEVICE_CREATE_ERROR_CODES,
  DEVICE_POLL_ERROR_CODES,
} from "./agent-device-http";
import {
  AGENT_WRITE_COMMANDS,
  AGENT_WRITE_LIMITS,
  AGENT_WRITE_SCHEMA_VERSION,
} from "./agent-write";

export const AGENT_API_VERSION = "v1";
export const AGENT_API_PREFIX = `/api/agent/${AGENT_API_VERSION}`;
export const AGENT_API_EXPOSED_SCOPES = ["content:read", "content:write"] as const;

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
  ORIGIN_REQUIRED: 403,
  ORIGIN_NOT_ALLOWED: 403,
  NOT_FOUND: 403,
  RESOURCE_NOT_FOUND: 404,
  TAXONOMY_NOT_FOUND: 404,
  SERIES_NOT_FOUND: 404,
  STORY_NOT_FOUND: 404,
  CHAPTER_NOT_FOUND: 404,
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
  LIMIT_EXCEEDED: 413,
  RESPONSE_TOO_LARGE: 413,
  CHAPTER_PROSE_LIMIT_EXCEEDED: 413,
  CHAPTER_LIMIT_EXCEEDED: 413,
  RELATIONSHIP_LIMIT_EXCEEDED: 413,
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
  INVALID_ENVELOPE: 422,
  UNSUPPORTED_SCHEMA_VERSION: 422,
  INVALID_IDEMPOTENCY_KEY: 422,
  INVALID_LABEL: 422,
  INVALID_MODE: 422,
  INVALID_COMMAND: 422,
  INVALID_FIELD: 422,
  INVALID_REFERENCE: 422,
  INCOMPATIBLE_REFERENCE: 422,
  EXPECTED_REVISION_REQUIRED: 422,
  INVALID_MARKDOWN: 422,
  DUPLICATE_TARGET: 422,
  DUPLICATE_OPERATION_ID: 422,
  DUPLICATE_CLIENT_REF: 422,
  DEPENDENCY_NOT_FOUND: 422,
  SELF_DEPENDENCY: 422,
  DEPENDENCY_CYCLE: 422,
  INVALID_AGENT_LABEL: 422,
  INVALID_SCOPES: 422,
  INVALID_SESSION_EXPIRY: 422,
  TAXONOMY_KIND_MISMATCH: 422,
  REVISION_CONFLICT: 409,
  SLUG_CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  REVERT_CONFLICT: 409,
  TAXONOMY_KIND_CONFLICT: 409,
  ORDER_MISMATCH: 409,
  AGENT_TASK_REQUEST_TOO_LARGE: 413,
  AGENT_TASK_RESULT_TOO_LARGE: 413,
  AGENT_TASK_RECOVERY_TOO_LARGE: 413,
  AGENT_TASK_AFFECTED_LIMIT: 413,
  INTERNAL_ERROR: 500,
  CMS_NOT_CONFIGURED: 503,
  CONVEX_TOKEN_UNAVAILABLE: 503,
  AGENT_SESSIONS_NOT_CONFIGURED: 503,
  AGENT_MCP_NOT_CONFIGURED: 503,
  PENDING_REQUEST_LIMIT: 503,
} as const;

export function agentApiStatusForCode(code: string) {
  return AGENT_API_ERRORS[code as keyof typeof AGENT_API_ERRORS] ?? 500;
}

const nullableString = { type: ["string", "null"] } as const;
const nullableInteger = { type: ["integer", "null"] } as const;
const identifier = { type: "string", minLength: 1 } as const;
const revision = { type: "integer", minimum: 0 } as const;
const writeText = (maxLength: number) => ({ type: "string", maxLength });
const writeRequiredText = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });
const writeSlug = {
  type: "string",
  minLength: 1,
  maxLength: AGENT_WRITE_LIMITS.maxSlugBytes,
  pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
} as const;
const stableResourceRef = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: { id: identifier },
} as const;
const packageResourceRef = {
  oneOf: [
    stableResourceRef,
    {
      type: "object",
      additionalProperties: false,
      required: ["clientRef"],
      properties: {
        clientRef: {
          type: "string",
          maxLength: AGENT_WRITE_LIMITS.maxClientRefBytes,
          pattern: "^[a-z][a-z0-9_-]*$",
        },
      },
    },
  ],
} as const;
const relationshipRefs = {
  type: "array",
  maxItems: AGENT_WRITE_LIMITS.maxRelationships,
  uniqueItems: true,
  items: packageResourceRef,
} as const;
const stableRelationshipRefs = {
  ...relationshipRefs,
  items: stableResourceRef,
} as const;
const writePatchRequirement = (fields: string[]) => ({
  anyOf: fields.map((field) => ({ required: [field] })),
});
const commandVariant = (type: string, input: Record<string, unknown>) => ({
  type: "object",
  additionalProperties: false,
  required: ["type", "input"],
  properties: { type: { const: type }, input },
});

const taxonomyCreateInput = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "name", "slug"],
  properties: {
    kind: { enum: ["genre", "trope", "warning"] },
    name: writeRequiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: writeSlug,
    description: writeText(AGENT_WRITE_LIMITS.maxLongTextBytes),
    authorNote: writeText(AGENT_WRITE_LIMITS.maxLongTextBytes),
  },
} as const;
const taxonomyUpdateInput = {
  type: "object",
  additionalProperties: false,
  required: ["target", "expectedRevision"],
  properties: {
    target: stableResourceRef,
    expectedRevision: revision,
    name: writeRequiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: writeSlug,
    description: writeText(AGENT_WRITE_LIMITS.maxLongTextBytes),
    authorNote: writeText(AGENT_WRITE_LIMITS.maxLongTextBytes),
  },
  ...writePatchRequirement(["name", "slug", "description", "authorNote"]),
} as const;
const seriesCreateInput = {
  type: "object",
  additionalProperties: false,
  required: ["title", "slug"],
  properties: {
    title: writeRequiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: writeSlug,
    description: writeText(AGENT_WRITE_LIMITS.maxLongTextBytes),
  },
} as const;
const seriesUpdateInput = {
  type: "object",
  additionalProperties: false,
  required: ["target", "expectedRevision"],
  properties: {
    target: stableResourceRef,
    expectedRevision: revision,
    title: writeRequiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: writeSlug,
    description: writeText(AGENT_WRITE_LIMITS.maxLongTextBytes),
  },
  ...writePatchRequirement(["title", "slug", "description"]),
} as const;
const storyCreateInput = {
  type: "object",
  additionalProperties: false,
  required: ["title", "slug", "synopsis"],
  properties: {
    title: writeRequiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: writeSlug,
    subtitle: writeText(AGENT_WRITE_LIMITS.maxShortTextBytes),
    synopsis: writeRequiredText(AGENT_WRITE_LIMITS.maxLongTextBytes),
    featured: { type: "boolean" },
    series: { oneOf: [packageResourceRef, { type: "null" }] },
    tags: relationshipRefs,
    warnings: relationshipRefs,
  },
} as const;
const storyUpdateInput = {
  type: "object",
  additionalProperties: false,
  required: ["target", "expectedRevision"],
  properties: {
    target: stableResourceRef,
    expectedRevision: revision,
    title: writeRequiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: writeSlug,
    subtitle: writeText(AGENT_WRITE_LIMITS.maxShortTextBytes),
    synopsis: writeRequiredText(AGENT_WRITE_LIMITS.maxLongTextBytes),
    featured: { type: "boolean" },
  },
  ...writePatchRequirement(["title", "slug", "subtitle", "synopsis", "featured"]),
} as const;
const storyRelationshipsInput = {
  type: "object",
  additionalProperties: false,
  required: ["story", "expectedRevision", "series", "tags", "warnings"],
  properties: {
    story: stableResourceRef,
    expectedRevision: revision,
    series: { oneOf: [packageResourceRef, { type: "null" }] },
    tags: relationshipRefs,
    warnings: relationshipRefs,
  },
} as const;
const chapterCreateInput = {
  type: "object",
  additionalProperties: false,
  required: ["story", "title", "slug", "bodyMarkdown"],
  properties: {
    story: packageResourceRef,
    title: writeRequiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: writeSlug,
    summary: writeText(AGENT_WRITE_LIMITS.maxShortTextBytes),
    bodyMarkdown: {
      type: "string",
      minLength: 1,
      maxLength: AGENT_WRITE_LIMITS.maxMarkdownBytes,
      description: `Canonical editorial Markdown; at most ${AGENT_WRITE_LIMITS.maxMarkdownBytes} UTF-8 bytes and ${AGENT_WRITE_LIMITS.maxMarkdownBlocks} blocks.`,
    },
  },
} as const;
const chapterUpdateInput = {
  type: "object",
  additionalProperties: false,
  required: ["target", "expectedRevision"],
  properties: {
    target: stableResourceRef,
    expectedRevision: revision,
    title: writeRequiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: writeSlug,
    summary: writeText(AGENT_WRITE_LIMITS.maxShortTextBytes),
    bodyMarkdown: chapterCreateInput.properties.bodyMarkdown,
  },
  ...writePatchRequirement(["title", "slug", "summary", "bodyMarkdown"]),
} as const;
const chapterReorderInput = {
  type: "object",
  additionalProperties: false,
  required: ["story", "chapters"],
  properties: {
    story: stableResourceRef,
    chapters: {
      type: "array",
      minItems: 1,
      maxItems: AGENT_WRITE_LIMITS.maxRelationships,
      uniqueItems: true,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["chapter", "expectedRevision"],
        properties: { chapter: stableResourceRef, expectedRevision: revision },
      },
    },
  },
} as const;

const agentWriteCommandSchema = {
  oneOf: [
    commandVariant("taxonomy.ensure", taxonomyCreateInput),
    commandVariant("taxonomy.create", taxonomyCreateInput),
    commandVariant("taxonomy.update", taxonomyUpdateInput),
    commandVariant("series.create", seriesCreateInput),
    commandVariant("series.update", seriesUpdateInput),
    commandVariant("story.create", storyCreateInput),
    commandVariant("story.update", storyUpdateInput),
    commandVariant("story.setRelationships", storyRelationshipsInput),
    commandVariant("chapter.createDraft", chapterCreateInput),
    commandVariant("chapter.updateContent", chapterUpdateInput),
    commandVariant("chapter.reorder", chapterReorderInput),
  ],
  discriminator: { propertyName: "type" },
} as const;

const singleStoryCreateInput = {
  ...storyCreateInput,
  properties: {
    ...storyCreateInput.properties,
    series: { oneOf: [stableResourceRef, { type: "null" }] },
    tags: stableRelationshipRefs,
    warnings: stableRelationshipRefs,
  },
} as const;
const singleStoryRelationshipsInput = {
  ...storyRelationshipsInput,
  properties: {
    ...storyRelationshipsInput.properties,
    series: { oneOf: [stableResourceRef, { type: "null" }] },
    tags: stableRelationshipRefs,
    warnings: stableRelationshipRefs,
  },
} as const;
const singleChapterCreateInput = {
  ...chapterCreateInput,
  properties: { ...chapterCreateInput.properties, story: stableResourceRef },
} as const;
const singleAgentWriteCommandSchema = {
  oneOf: [
    commandVariant("taxonomy.ensure", taxonomyCreateInput),
    commandVariant("taxonomy.create", taxonomyCreateInput),
    commandVariant("taxonomy.update", taxonomyUpdateInput),
    commandVariant("series.create", seriesCreateInput),
    commandVariant("series.update", seriesUpdateInput),
    commandVariant("story.create", singleStoryCreateInput),
    commandVariant("story.update", storyUpdateInput),
    commandVariant("story.setRelationships", singleStoryRelationshipsInput),
    commandVariant("chapter.createDraft", singleChapterCreateInput),
    commandVariant("chapter.updateContent", chapterUpdateInput),
    commandVariant("chapter.reorder", chapterReorderInput),
  ],
  discriminator: { propertyName: "type" },
} as const;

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
  AgentWriteCommand: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...agentWriteCommandSchema,
  },
  AgentSingleWriteCommand: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...singleAgentWriteCommandSchema,
  },
  AgentCommandEnvelope: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["schemaVersion", "label", "idempotencyKey", "command"],
    properties: {
      schemaVersion: { const: AGENT_WRITE_SCHEMA_VERSION },
      label: writeRequiredText(AGENT_WRITE_LIMITS.maxLabelBytes),
      idempotencyKey: { type: "string", format: "uuid" },
      command: { $ref: "#/components/schemas/AgentSingleWriteCommand" },
    },
  },
  AgentContentPackage: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["schemaVersion", "label", "idempotencyKey", "mode", "operations"],
    properties: {
      schemaVersion: { const: AGENT_WRITE_SCHEMA_VERSION },
      label: writeRequiredText(AGENT_WRITE_LIMITS.maxLabelBytes),
      idempotencyKey: { type: "string", format: "uuid" },
      mode: { enum: ["execute", "stage"] },
      operations: {
        type: "array",
        minItems: 1,
        maxItems: AGENT_WRITE_LIMITS.maxOperations,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["operationId", "command"],
          properties: {
            operationId: {
              type: "string",
              maxLength: AGENT_WRITE_LIMITS.maxOperationIdBytes,
              pattern: "^[a-z][a-z0-9_-]*$",
            },
            clientRef: {
              type: "string",
              maxLength: AGENT_WRITE_LIMITS.maxClientRefBytes,
              pattern: "^[a-z][a-z0-9_-]*$",
            },
            dependsOn: {
              type: "array",
              maxItems: AGENT_WRITE_LIMITS.maxDependenciesPerOperation,
              uniqueItems: true,
              items: {
                type: "string",
                maxLength: AGENT_WRITE_LIMITS.maxOperationIdBytes,
                pattern: "^[a-z][a-z0-9_-]*$",
              },
            },
            command: { $ref: "#/components/schemas/AgentWriteCommand" },
          },
        },
      },
    },
  },
  AgentExecutePackage: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    allOf: [
      { $ref: "#/components/schemas/AgentContentPackage" },
      { type: "object", properties: { mode: { const: "execute" } } },
    ],
  },
  AgentStagePackage: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    allOf: [
      { $ref: "#/components/schemas/AgentContentPackage" },
      { type: "object", properties: { mode: { const: "stage" } } },
    ],
  },
  AgentCommandResult: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    oneOf: [
      {
        type: "object",
        additionalProperties: false,
        required: ["resource", "id", "revision", "created", "changed"],
        properties: {
          resource: { enum: ["taxonomy", "series", "story", "chapter"] },
          id: identifier,
          revision,
          created: { type: "boolean" },
          changed: { type: "boolean" },
        },
      },
      {
        type: "object",
        additionalProperties: false,
        required: ["resource", "storyId", "orderedIds", "changed"],
        properties: {
          resource: { const: "chapter" },
          storyId: identifier,
          orderedIds: { type: "array", items: identifier },
          changed: { type: "boolean" },
        },
      },
    ],
  },
  AgentCommandExecution: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["agentTaskId", "replayed", "result"],
    properties: {
      agentTaskId: identifier,
      replayed: { type: "boolean" },
      result: { $ref: "#/components/schemas/AgentCommandResult" },
    },
  },
  AgentPackageValidation: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["valid", "mode", "operationCount", "operationIds"],
    properties: {
      valid: { const: true },
      mode: { enum: ["execute", "stage"] },
      operationCount: {
        type: "integer",
        minimum: 1,
        maximum: AGENT_WRITE_LIMITS.maxOperations,
      },
      operationIds: {
        type: "array",
        minItems: 1,
        maxItems: AGENT_WRITE_LIMITS.maxOperations,
        uniqueItems: true,
        items: { type: "string" },
      },
    },
  },
  AgentPackageExecution: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["agentTaskId", "replayed", "result"],
    properties: {
      agentTaskId: identifier,
      replayed: { type: "boolean" },
      result: {
        type: "object",
        additionalProperties: false,
        required: ["mode", "sourceMode", "operations", "clientRefs"],
        properties: {
          mode: { const: "execute" },
          sourceMode: { enum: ["execute", "stage"] },
          operations: {
            type: "array",
            minItems: 1,
            maxItems: AGENT_WRITE_LIMITS.maxOperations,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["operationId", "result"],
              properties: {
                operationId: { type: "string" },
                result: { $ref: "#/components/schemas/AgentCommandResult" },
              },
            },
          },
          clientRefs: {
            type: "object",
            additionalProperties: {
              type: "object",
              additionalProperties: false,
              required: ["resource", "id"],
              properties: {
                resource: { enum: ["taxonomy", "series", "story", "chapter"] },
                id: identifier,
              },
            },
          },
        },
      },
    },
  },
  AgentPackageStaged: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: [
      "changeSetId",
      "status",
      "mode",
      "label",
      "operationCount",
      "createdAt",
      "validatedAt",
      "replayed",
    ],
    properties: {
      changeSetId: identifier,
      status: { const: "validated" },
      mode: { const: "stage" },
      label: writeRequiredText(AGENT_WRITE_LIMITS.maxLabelBytes),
      operationCount: {
        type: "integer",
        minimum: 1,
        maximum: AGENT_WRITE_LIMITS.maxOperations,
      },
      createdAt: { type: "integer" },
      validatedAt: { type: "integer" },
      replayed: { type: "boolean" },
    },
  },
  AgentTaskAffectedRecord: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["resource", "id", "created", "resultingRevision"],
    properties: {
      resource: { enum: ["taxonomy", "series", "story", "chapter"] },
      id: identifier,
      created: { type: "boolean" },
      beforeRevision: revision,
      resultingRevision: revision,
    },
  },
  LatestAgentTask: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["agentTaskId", "label", "kind", "source", "status", "completedAt", "canRevert", "affectedRecords"],
    properties: {
      agentTaskId: identifier,
      label: { type: "string" },
      kind: { enum: ["command", "package"] },
      source: { enum: ["author-cookie", "delegated"] },
      status: { enum: ["completed", "reverted"] },
      completedAt: { type: "integer" },
      canRevert: { type: "boolean" },
      affectedRecords: {
        type: "array",
        maxItems: 200,
        items: { $ref: "#/components/schemas/AgentTaskAffectedRecord" },
      },
    },
  },
  AgentTaskRevert: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["agentTaskId", "status", "revertedAt", "affectedRecords"],
    properties: {
      agentTaskId: identifier,
      status: { const: "reverted" },
      revertedAt: { type: "integer" },
      affectedRecords: {
        type: "array",
        maxItems: 200,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["resource", "id", "action"],
          properties: {
            resource: { enum: ["taxonomy", "series", "story", "chapter"] },
            id: identifier,
            action: { enum: ["restored", "deleted"] },
            revision,
          },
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
        items: { enum: AGENT_API_EXPOSED_SCOPES },
        contains: { const: "content:read" },
        minContains: 1,
      },
      expiresInSeconds: {
        type: "integer",
        minimum: AGENT_SESSION_LIMITS.minSessionSeconds,
        maximum: AGENT_SESSION_LIMITS.maxSessionSeconds,
      },
    },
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
      scopes: {
        type: "array",
        minItems: 1,
        uniqueItems: true,
        items: { enum: AGENT_API_EXPOSED_SCOPES },
      },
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
  paths["/commands"] = {
    post: {
      operationId: "executeEditorialCommand",
      summary: "Execute one bounded routine editorial command",
      security: readSecurity,
      requestBody: writeRequestBody("AgentCommandEnvelope"),
      responses: writeResponses(runtime, "AgentCommandExecution"),
    },
  };
  paths["/packages/validate"] = {
    post: {
      operationId: "validateEditorialPackage",
      summary: "Validate one bounded executable content package without writing",
      security: readSecurity,
      requestBody: writeRequestBody("AgentContentPackage"),
      responses: writeResponses(runtime, "AgentPackageValidation"),
    },
  };
  paths["/packages/execute"] = {
    post: {
      operationId: "executeEditorialPackage",
      summary: "Atomically execute one validated routine content package",
      security: readSecurity,
      requestBody: writeRequestBody("AgentExecutePackage"),
      responses: writeResponses(runtime, "AgentPackageExecution"),
    },
  };
  paths["/packages/stage"] = {
    post: {
      operationId: "stageEditorialPackage",
      summary: "Validate and stage one bounded package without changing active content",
      security: readSecurity,
      requestBody: writeRequestBody("AgentStagePackage"),
      responses: writeResponses(runtime, "AgentPackageStaged"),
    },
  };
  paths["/agent-tasks/latest"] = {
    get: {
      operationId: "getLatestAgentTask",
      summary: "Inspect only the newest AI content task and its revert eligibility",
      security: readSecurity,
      responses: {
        "200": {
          description: "Newest task, or null when no task exists",
          content: {
            "application/json": {
              schema: {
                oneOf: [
                  { $ref: "#/components/schemas/LatestAgentTask" },
                  { type: "null" },
                ],
              },
            },
          },
        },
        ...errorResponsesFor(runtime === "author-cookie"
          ? ["HOST_MISMATCH", "AUTH_REQUIRED", "AUTHOR_REQUIRED", "CROSS_SITE_REQUEST", "CMS_NOT_CONFIGURED", "CONVEX_TOKEN_UNAVAILABLE"]
          : ["AUTH_REQUIRED", "INVALID_AGENT_SESSION", "AGENT_SESSION_REVOKED", "AGENT_SESSION_EXPIRED", "AGENT_SESSION_NOT_FOUND", "AUTHOR_REQUIRED", "INSUFFICIENT_SCOPE", "AGENT_SESSIONS_NOT_CONFIGURED"]),
      },
    },
  };
  paths["/agent-tasks/latest/revert"] = {
    post: {
      operationId: "revertLatestAgentTask",
      summary: "Atomically revert only the newest AI content task",
      description: "Fails with REVERT_CONFLICT if the newest task is already reverted, content drifted, or a created record is unsafe to remove. Older tasks never become eligible.",
      security: readSecurity,
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: { type: "object", additionalProperties: false },
          },
        },
      },
      responses: {
        "200": successResponse("Latest AI task reverted", "AgentTaskRevert"),
        ...errorResponsesFor([
          "REVERT_CONFLICT", "INVALID_JSON", "INVALID_JSON_BODY", "UNKNOWN_FIELD",
          "REQUEST_TOO_LARGE", "JSON_REQUIRED",
          ...(runtime === "author-cookie"
            ? ["HOST_MISMATCH", "AUTH_REQUIRED", "AUTHOR_REQUIRED", "CROSS_SITE_REQUEST", "ORIGIN_REQUIRED", "CMS_NOT_CONFIGURED", "CONVEX_TOKEN_UNAVAILABLE"]
            : ["AUTH_REQUIRED", "INVALID_AGENT_SESSION", "AGENT_SESSION_REVOKED", "AGENT_SESSION_EXPIRED", "AGENT_SESSION_NOT_FOUND", "AUTHOR_REQUIRED", "INSUFFICIENT_SCOPE", "AGENT_SESSIONS_NOT_CONFIGURED"]),
        ]),
      },
    },
  };
  return {
    openapi: "3.1.1",
    info: {
      title: "Haunted Letterbox Agent API",
      version: "1.0.0",
      description: "Editorial reads, routine commands, package validation/execution, optional change-set staging, delegated Streamable HTTP MCP, and bounded latest-task recovery. Publishing, media, comments, and social administration are not exposed.",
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

export function agentCapabilities(servers: AgentApiServers, runtime: AgentApiRuntime) {
  const authorCookieServer = {
    url: servers.cookieBaseUrl,
    authentication: "Existing signed-in Clerk author cookie plus current author allowlist",
    scopes: ["content:read", "content:write"],
    operations: ["discovery", "editorialReads", "routineCommands", "packageValidation", "packageExecution", "packageStaging", "latestTaskRecovery"],
  } as const;
  const delegatedServer = {
    url: servers.delegatedBaseUrl,
    authentication: "Authorization: Bearer <approved opaque device/session secret>",
    scopes: ["content:read", "content:write"],
    operations: ["discovery", "deviceAuthorization", "mcp", "editorialReads", "routineCommands", "packageValidation", "packageExecution", "packageStaging", "latestTaskRecovery"],
    device: {
      create: `${servers.delegatedBaseUrl}/device/requests`,
      poll: `${servers.delegatedBaseUrl}/device/poll`,
    },
    mcp: {
      url: `${servers.cookieBaseUrl}/mcp`,
      transport: "Streamable HTTP (stateless JSON response mode)",
      authentication: "Clerk OAuth for standard MCP clients, or an approved delegated bearer session",
    },
  } as const;
  return {
    apiVersion: AGENT_API_VERSION,
    runtime,
    server: runtime === "author-cookie" ? authorCookieServer : delegatedServer,
    contract: {
      authorCookie: `${servers.cookieBaseUrl}/contract`,
      delegated: `${servers.delegatedBaseUrl}/contract`,
    },
    openapi: {
      authorCookie: `${servers.cookieBaseUrl}/openapi.json`,
      delegated: `${servers.delegatedBaseUrl}/openapi.json`,
    },
    jsonSchema: "OpenAPI components.schemas (JSON Schema 2020-12)",
    // Cross-runtime directory for connection handoff; `server` is the active boundary.
    servers: {
      directoryOnly: true,
      authorCookie: authorCookieServer,
      delegated: delegatedServer,
    },
    capabilities: {
      reads: [...AGENT_READ_RESOURCES],
      taxonomyKinds: ["genre", "trope", "warning"],
      chapterDetailIncludes: "Markdown prose",
      writes: true,
      commands: [...AGENT_WRITE_COMMANDS],
      packages: ["validate", "execute", "stage"],
      revert: {
        available: true,
        policy: "Only the newest completed AI task; any drift conflicts atomically; older tasks never become eligible",
      },
      mcp: {
        available: true,
        url: `${servers.cookieBaseUrl}/mcp`,
        transport: "streamable-http",
        authorization: "Clerk OAuth 2.1 discovery with dynamic client registration, or delegated device bearer",
      },
      publishing: false,
      excluded: ["publish", "media", "comments", "socialAccounts", "arbitraryTables"],
    },
    scopes: [...AGENT_API_EXPOSED_SCOPES],
    limits: {
      ...AGENT_READ_LIMITS,
      writes: AGENT_WRITE_LIMITS,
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

const COMMON_WRITE_ERROR_CODES = [
  "INVALID_JSON",
  "RESOURCE_NOT_FOUND",
  "TAXONOMY_NOT_FOUND",
  "SERIES_NOT_FOUND",
  "STORY_NOT_FOUND",
  "CHAPTER_NOT_FOUND",
  "REVISION_CONFLICT",
  "SLUG_CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "TAXONOMY_KIND_CONFLICT",
  "ORDER_MISMATCH",
  "REQUEST_TOO_LARGE",
  "LIMIT_EXCEEDED",
  "AGENT_TASK_REQUEST_TOO_LARGE",
  "AGENT_TASK_RESULT_TOO_LARGE",
  "AGENT_TASK_RECOVERY_TOO_LARGE",
  "AGENT_TASK_AFFECTED_LIMIT",
  "CHAPTER_PROSE_LIMIT_EXCEEDED",
  "CHAPTER_LIMIT_EXCEEDED",
  "RELATIONSHIP_LIMIT_EXCEEDED",
  "JSON_REQUIRED",
  "INVALID_RESOURCE_ID",
  "INVALID_ENVELOPE",
  "UNSUPPORTED_SCHEMA_VERSION",
  "INVALID_IDEMPOTENCY_KEY",
  "INVALID_LABEL",
  "INVALID_MODE",
  "INVALID_COMMAND",
  "INVALID_FIELD",
  "INVALID_REFERENCE",
  "INCOMPATIBLE_REFERENCE",
  "EXPECTED_REVISION_REQUIRED",
  "INVALID_MARKDOWN",
  "DUPLICATE_TARGET",
  "DUPLICATE_OPERATION_ID",
  "DUPLICATE_CLIENT_REF",
  "DEPENDENCY_NOT_FOUND",
  "SELF_DEPENDENCY",
  "DEPENDENCY_CYCLE",
  "UNKNOWN_FIELD",
  "TAXONOMY_KIND_MISMATCH",
  "INTERNAL_ERROR",
] as const;

const COOKIE_WRITE_ERROR_CODES = [
  "HOST_MISMATCH",
  "AUTH_REQUIRED",
  "AUTHOR_REQUIRED",
  "CROSS_SITE_REQUEST",
  "ORIGIN_REQUIRED",
  "NOT_FOUND",
  "CMS_NOT_CONFIGURED",
  "CONVEX_TOKEN_UNAVAILABLE",
] as const;

const DELEGATED_WRITE_ERROR_CODES = [
  "AUTH_REQUIRED",
  "INVALID_AGENT_SESSION",
  "AGENT_SESSION_REVOKED",
  "AGENT_SESSION_EXPIRED",
  "AGENT_SESSION_NOT_FOUND",
  "AUTHOR_REQUIRED",
  "INSUFFICIENT_SCOPE",
  "AGENT_SESSIONS_NOT_CONFIGURED",
] as const;

function writeRequestBody(schema:
  | "AgentCommandEnvelope"
  | "AgentContentPackage"
  | "AgentExecutePackage"
  | "AgentStagePackage"
) {
  return {
    required: true,
    content: {
      "application/json": { schema: { $ref: `#/components/schemas/${schema}` } },
    },
  };
}

function writeResponses(
  runtime: AgentApiRuntime,
  successSchema:
    | "AgentCommandExecution"
    | "AgentPackageValidation"
    | "AgentPackageExecution"
    | "AgentPackageStaged",
) {
  const codes = [
    ...COMMON_WRITE_ERROR_CODES,
    ...(runtime === "author-cookie" ? COOKIE_WRITE_ERROR_CODES : DELEGATED_WRITE_ERROR_CODES),
  ];
  const byStatus = new Map<number, string[]>();
  for (const code of codes) {
    const status = agentApiStatusForCode(code);
    const existing = byStatus.get(status) ?? [];
    if (!existing.includes(code)) existing.push(code);
    byStatus.set(status, existing);
  }
  return {
    "200": successResponse("Successful bounded editorial operation", successSchema),
    ...Object.fromEntries([...byStatus.entries()].map(([status, statusCodes]) => [
      String(status),
      {
        description: `Editorial write endpoint error (${status})`,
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
                  properties: { code: { type: "string", enum: statusCodes } },
                },
              },
            },
          },
        },
      },
    ])),
  };
}

function errorResponsesFor(codes: readonly string[]) {
  const byStatus = new Map<number, string[]>();
  for (const code of codes) {
    const status = agentApiStatusForCode(code);
    const existing = byStatus.get(status) ?? [];
    if (!existing.includes(code)) existing.push(code);
    byStatus.set(status, existing);
  }
  return Object.fromEntries([...byStatus.entries()].map(([status, statusCodes]) => [
    String(status),
    {
      description: `Agent endpoint error (${status})`,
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
                properties: { code: { type: "string", enum: statusCodes } },
              },
            },
          },
        },
      },
    },
  ]));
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
