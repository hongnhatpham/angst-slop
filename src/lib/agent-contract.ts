import { CONTENT_CHANGE_SET_LIMITS } from "./content-change-set";

export const agentContract = {
  name: "Haunted Letterbox author agent API",
  version: 1,
  authentication: {
    method: "Existing signed-in Clerk author session",
    transport: "Same-origin browser fetch with credentials included",
    credentials: "Never place Clerk or Convex tokens in payloads",
  },
  limits: {
    ...CONTENT_CHANGE_SET_LIMITS,
    exportSelection: 100,
    exportChapters: 100,
    exportBlocks: 1_000,
    exportBytes: 250_000,
  },
  publishing: {
    supported: false,
    rule: "Applying a content change set never publishes, schedules, unpublishes, reorders, archives, or changes visibility.",
  },
  endpoints: {
    contract: { method: "GET", path: "/api/admin/agent-contract" },
    export: {
      method: "GET",
      path: "/api/admin/content/export",
      repeatableQuery: ["storyId", "storySlug", "chapterId", "chapter=story-slug/chapter-slug"],
      result: "Editable Markdown and metadata plus read-only publication state, stable IDs, and revisions",
    },
    list: { method: "GET", path: "/api/admin/content/change-sets" },
    create: { method: "POST", path: "/api/admin/content/change-sets" },
    detail: { method: "GET", path: "/api/admin/content/change-sets/{changeSetId}" },
    validate: { method: "POST", path: "/api/admin/content/change-sets/{changeSetId}/validate", body: {} },
    apply: { method: "POST", path: "/api/admin/content/change-sets/{changeSetId}/apply", body: { confirm: true } },
  },
  requestSchema: {
    schemaVersion: 1,
    idempotencyKey: "UUID",
    label: "1-200 character description",
    operations: [{
      operationId: "client-unique string",
      operation: "update",
      target: { type: "story | chapter", id: "stable Convex ID", storySlug: "optional label", chapterSlug: "optional label" },
      expectedRevision: "non-negative integer from export",
      patch: "strict allowlisted fields",
    }],
  },
  editableFields: {
    story: ["title", "slug", "subtitle", "synopsis"],
    chapter: ["title", "slug", "summary", "bodyMarkdown"],
  },
  protectedFields: ["status", "storyId", "seriesId", "sortOrder", "scheduledFor", "publishedAt", "latestPublishedAt", "tagIds", "warningTagIds"],
  markdown: {
    blocks: ["paragraph", "blockquote using > ", "scene break using ---"],
    marks: ["**bold**", "*italic*", "***bold italic***"],
    unsupported: ["raw HTML", "headings", "lists", "links", "code fences"],
  },
  errors: [
    "AUTH_REQUIRED", "AUTHOR_REQUIRED", "CMS_NOT_CONFIGURED", "CONVEX_TOKEN_UNAVAILABLE",
    "HOST_MISMATCH",
    "CROSS_SITE_REQUEST", "ORIGIN_REQUIRED", "JSON_REQUIRED", "REQUEST_TOO_LARGE",
    "INVALID_JSON", "INVALID_ENVELOPE", "INVALID_CHANGE_SET_ID", "INVALID_EXPORT_SELECTOR",
    "EXPORT_SELECTION_REQUIRED", "EXPORT_LIMIT_EXCEEDED",
    "UNSUPPORTED_SCHEMA_VERSION", "UNKNOWN_FIELD", "INVALID_OPERATION", "INVALID_PROSE",
    "PROTECTED_FIELD", "DUPLICATE_TARGET", "UNSUPPORTED_MARKDOWN", "LIMIT_EXCEEDED", "TARGET_NOT_FOUND",
    "REVISION_CONFLICT", "SLUG_CONFLICT", "CHANGE_SET_NOT_FOUND",
    "CHANGE_SET_NOT_VALIDATED", "CHANGE_SET_SUPERSEDED", "CHANGE_SET_CONFLICT",
    "IDEMPOTENCY_CONFLICT", "APPLY_CONFIRMATION_REQUIRED", "RATE_LIMITED", "INTERNAL_ERROR",
  ],
} as const;
