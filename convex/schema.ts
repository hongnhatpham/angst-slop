import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const userRole = v.union(v.literal("author"), v.literal("admin"));

const seriesStatus = v.union(
  v.literal("draft"),
  v.literal("published"),
  v.literal("hidden"),
  v.literal("archived"),
);

const storyStatus = v.union(
  v.literal("draft"),
  v.literal("ongoing"),
  v.literal("completed"),
  v.literal("hidden"),
  v.literal("archived"),
);

const chapterStatus = v.union(
  v.literal("draft"),
  v.literal("scheduled"),
  v.literal("published"),
  v.literal("hidden"),
  v.literal("archived"),
);

const tagKind = v.union(
  v.literal("genre"),
  v.literal("trope"),
  v.literal("warning"),
);

const scheduledPublishStatus = v.union(
  v.literal("queued"),
  v.literal("completed"),
  v.literal("canceled"),
  v.literal("failed"),
);

const commentTargetType = v.union(
  v.literal("series"),
  v.literal("story"),
  v.literal("chapter"),
);

const commentStatus = v.union(
  v.literal("visible"),
  v.literal("hidden"),
  v.literal("deleted"),
);

const textMark = v.union(v.literal("bold"), v.literal("italic"));

const agentScope = v.union(
  v.literal("content:read"),
  v.literal("content:write"),
  v.literal("publish"),
);

const agentTaskSource = v.union(
  v.literal("author-cookie"),
  v.literal("delegated"),
);

const agentTaskKind = v.union(
  v.literal("command"),
  v.literal("package"),
);

const agentTaskResource = v.union(
  v.literal("taxonomy"),
  v.literal("series"),
  v.literal("story"),
  v.literal("chapter"),
);

const agentTaskAffectedRecord = v.object({
  resource: agentTaskResource,
  id: v.string(),
  created: v.boolean(),
  beforeRevision: v.optional(v.number()),
  resultingRevision: v.number(),
});

const richTextSpan = v.object({
  text: v.string(),
  marks: v.optional(v.array(textMark)),
});

export default defineSchema({
  users: defineTable({
    clerkUserId: v.string(),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    role: userRole,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_clerk_user_id", ["clerkUserId"])
    .index("by_role", ["role"]),

  coverAssets: defineTable({
    storageId: v.id("_storage"),
    uploadedBy: v.id("users"),
    fileName: v.optional(v.string()),
    contentType: v.optional(v.string()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    altText: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_storage_id", ["storageId"])
    .index("by_uploaded_by", ["uploadedBy"]),

  series: defineTable({
    authorId: v.id("users"),
    title: v.string(),
    slug: v.string(),
    description: v.optional(v.string()),
    status: seriesStatus,
    sortOrder: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Optional keeps existing production documents readable. Missing is revision 0.
    revision: v.optional(v.number()),
  })
    .index("by_slug", ["slug"])
    .index("by_status", ["status"])
    .index("by_status_slug", ["status", "slug"])
    .index("by_author", ["authorId"]),

  stories: defineTable({
    authorId: v.id("users"),
    seriesId: v.optional(v.id("series")),
    coverAssetId: v.optional(v.id("coverAssets")),
    title: v.string(),
    slug: v.string(),
    subtitle: v.optional(v.string()),
    synopsis: v.string(),
    status: storyStatus,
    featured: v.boolean(),
    tagIds: v.array(v.id("tags")),
    warningTagIds: v.array(v.id("tags")),
    sortOrder: v.optional(v.number()),
    publishedAt: v.optional(v.number()),
    latestPublishedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Optional keeps pre-change-set production documents readable. Missing is revision 0.
    revision: v.optional(v.number()),
  })
    .index("by_slug", ["slug"])
    .index("by_status", ["status"])
    .index("by_status_featured", ["status", "featured"])
    .index("by_status_latest_published", ["status", "latestPublishedAt"])
    .index("by_series", ["seriesId"])
    .index("by_series_status", ["seriesId", "status"])
    .index("by_author", ["authorId"]),

  storyTags: defineTable({
    storyId: v.id("stories"),
    tagId: v.id("tags"),
    tagKind,
    createdAt: v.number(),
  })
    .index("by_story", ["storyId"])
    .index("by_tag", ["tagId"])
    .index("by_tag_kind", ["tagId", "tagKind"]),

  chapters: defineTable({
    storyId: v.id("stories"),
    authorId: v.id("users"),
    title: v.string(),
    slug: v.string(),
    summary: v.optional(v.string()),
    status: chapterStatus,
    sortOrder: v.number(),
    wordCount: v.optional(v.number()),
    scheduledFor: v.optional(v.number()),
    publishedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Covers both this row and its chapterBlocks.
    revision: v.optional(v.number()),
  })
    .index("by_story_slug", ["storyId", "slug"])
    .index("by_story_status_order", ["storyId", "status", "sortOrder"])
    .index("by_story_order", ["storyId", "sortOrder"])
    .index("by_status_published_at", ["status", "publishedAt"])
    .index("by_status_scheduled_for", ["status", "scheduledFor"]),

  chapterBlocks: defineTable({
    chapterId: v.id("chapters"),
    storyId: v.id("stories"),
    sortOrder: v.number(),
    kind: v.union(
      v.literal("paragraph"),
      v.literal("blockquote"),
      v.literal("sceneBreak"),
      v.literal("heading"),
    ),
    spans: v.optional(v.array(richTextSpan)),
    text: v.optional(v.string()),
    level: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_chapter_order", ["chapterId", "sortOrder"])
    .index("by_story_chapter_order", ["storyId", "chapterId", "sortOrder"]),

  tags: defineTable({
    authorId: v.id("users"),
    kind: tagKind,
    name: v.string(),
    slug: v.string(),
    description: v.optional(v.string()),
    authorNote: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Optional keeps existing production documents readable. Missing is revision 0.
    revision: v.optional(v.number()),
  })
    .index("by_slug", ["slug"])
    .index("by_kind_slug", ["kind", "slug"])
    .index("by_kind_name", ["kind", "name"]),

  scheduledPublishes: defineTable({
    chapterId: v.id("chapters"),
    storyId: v.id("stories"),
    requestedBy: v.id("users"),
    scheduledFor: v.number(),
    status: scheduledPublishStatus,
    scheduledFunctionId: v.optional(v.id("_scheduled_functions")),
    completedAt: v.optional(v.number()),
    failureReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_chapter", ["chapterId"])
    .index("by_story_status", ["storyId", "status"])
    .index("by_status_scheduled_for", ["status", "scheduledFor"]),

  agentSessions: defineTable({
    authorSubject: v.string(),
    authorId: v.id("users"),
    authorEmail: v.optional(v.string()),
    deviceDigest: v.string(),
    agentLabel: v.string(),
    scopes: v.array(agentScope),
    status: v.union(
      v.literal("active"),
      v.literal("revoked"),
      v.literal("expired"),
    ),
    activeKey: v.optional(v.string()),
    approvedAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    revokedBySubject: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_device_digest", ["deviceDigest"])
    .index("by_active", ["activeKey"])
    .index("by_created", ["createdAt"]),

  agentDeviceRequests: defineTable({
    deviceDigest: v.string(),
    humanCodeDigest: v.optional(v.string()),
    agentLabel: v.string(),
    requestedScopes: v.array(agentScope),
    requestedSessionSeconds: v.number(),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("denied"),
      v.literal("expired"),
    ),
    pendingKey: v.optional(v.string()),
    boundAuthorSubject: v.optional(v.string()),
    reviewExpiresAt: v.optional(v.number()),
    authorSubject: v.optional(v.string()),
    sessionId: v.optional(v.id("agentSessions")),
    pollCount: v.number(),
    lastPolledAt: v.optional(v.number()),
    createdAt: v.number(),
    expiresAt: v.number(),
    resolvedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_device_digest", ["deviceDigest"])
    .index("by_human_code_digest", ["humanCodeDigest"])
    .index("by_pending", ["pendingKey"])
    .index("by_created", ["createdAt"]),

  agentHumanCodeAttempts: defineTable({
    authorSubject: v.string(),
    failedAttempts: v.number(),
    windowStartedAt: v.number(),
    blockedUntil: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_author", ["authorSubject"]),

  agentRateLimits: defineTable({
    key: v.string(),
    attempts: v.number(),
    windowStartedAt: v.number(),
    blockedUntil: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_updated", ["updatedAt"]),

  agentTasks: defineTable({
    authorId: v.id("users"),
    lookupKey: v.string(),
    idempotencyKey: v.string(),
    requestChecksum: v.string(),
    source: agentTaskSource,
    agentSessionId: v.optional(v.id("agentSessions")),
    agentLabel: v.optional(v.string()),
    kind: agentTaskKind,
    label: v.string(),
    status: v.union(v.literal("completed"), v.literal("reverted")),
    // Canonical JSON keeps the recorded result structured and size-bounded.
    resultJson: v.string(),
    // Canonical, bounded before/safety data for latest-task recovery.
    recoveryJson: v.string(),
    affectedRecords: v.array(agentTaskAffectedRecord),
    createdAt: v.number(),
    completedAt: v.number(),
    // Reserved for the bounded latest-task recovery phase.
    revertedAt: v.optional(v.number()),
    revertedByAuthorId: v.optional(v.id("users")),
    revertedBySource: v.optional(agentTaskSource),
    revertedByAgentSessionId: v.optional(v.id("agentSessions")),
  })
    .index("by_lookup_key", ["lookupKey"])
    .index("by_author_completed", ["authorId", "completedAt"])
    .index("by_session_completed", ["agentSessionId", "completedAt"]),

  contentChangeSets: defineTable({
    authorSubject: v.string(),
    // Missing means the original update-only prototype contract.
    contractKind: v.optional(v.union(
      v.literal("legacy-update"),
      v.literal("agent-package"),
    )),
    authorId: v.optional(v.id("users")),
    createdBySource: v.optional(agentTaskSource),
    createdByAgentSessionId: v.optional(v.id("agentSessions")),
    lookupKey: v.string(),
    idempotencyKey: v.string(),
    checksum: v.string(),
    label: v.string(),
    schemaVersion: v.number(),
    status: v.union(v.literal("draft"), v.literal("validated"), v.literal("applied"), v.literal("superseded")),
    createdAt: v.number(),
    validatedAt: v.optional(v.number()),
    appliedAt: v.optional(v.number()),
    validation: v.optional(v.any()),
    result: v.optional(v.any()),
    // Canonical parsed package; bounded to the agent request limit before insert.
    packageJson: v.optional(v.string()),
  })
    .index("by_lookup_key", ["lookupKey"])
    .index("by_author_created", ["authorSubject", "createdAt"])
    .index("by_author_applied", ["authorSubject", "appliedAt"]),

  contentChangeSetOperations: defineTable({
    changeSetId: v.id("contentChangeSets"),
    order: v.number(),
    operationId: v.string(),
    targetType: v.union(v.literal("story"), v.literal("chapter")),
    targetId: v.string(),
    expectedRevision: v.number(),
    patch: v.any(),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    validation: v.optional(v.any()),
    appliedRevision: v.optional(v.number()),
  })
    .index("by_change_set_order", ["changeSetId", "order"])
    .index("by_change_set_target", ["changeSetId", "targetId"]),

  comments: defineTable({
    seriesId: v.optional(v.id("series")),
    storyId: v.optional(v.id("stories")),
    chapterId: v.optional(v.id("chapters")),
    targetType: commentTargetType,
    body: v.string(),
    sourceHash: v.optional(v.string()),
    status: commentStatus,
    reviewed: v.boolean(),
    editedAt: v.optional(v.number()),
    hiddenAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_series_status_created", ["seriesId", "status", "createdAt"])
    .index("by_story_status_created", ["storyId", "status", "createdAt"])
    .index("by_chapter_status_created", ["chapterId", "status", "createdAt"])
    .index("by_source_created", ["sourceHash", "createdAt"])
    .index("by_status_reviewed_created", ["status", "reviewed", "createdAt"]),

  commentSourceAttempts: defineTable({
    sourceHash: v.string(),
    rejectedCount: v.number(),
    lastRejectedAt: v.optional(v.number()),
    blockedUntil: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_source", ["sourceHash"]),

  socialAccounts: defineTable({
    authorId: v.id("users"),
    platform: v.string(),
    label: v.string(),
    url: v.string(),
    handle: v.optional(v.string()),
    visible: v.boolean(),
    sortOrder: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_author", ["authorId"])
    .index("by_visible_order", ["visible", "sortOrder"]),
});
