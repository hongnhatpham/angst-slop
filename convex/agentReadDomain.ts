import type { GenericDataModel, GenericQueryCtx } from "convex/server";
import type { GenericId } from "convex/values";
import { blocksToMarkdown } from "../src/lib/content-change-set";
import {
  AGENT_READ_LIMITS,
  parseAgentReadRequest,
  type AgentReadRequest,
  type AgentReadResource,
} from "../src/lib/agent-read";
import type { RichTextSpan, SerializedChapterBlock } from "../src/lib/chapter-serialization";

type QueryCtx = GenericQueryCtx<GenericDataModel>;
type Doc = Record<string, unknown> & {
  _id: GenericId<string>;
  _creationTime: number;
};
type ListRelations = { stories?: Doc[]; chapters?: Doc[] };

/** Shared, resource-specific projection for Clerk-cookie and delegated reads. */
export async function projectAgentRead(ctx: QueryCtx, input: unknown) {
  const request = parseAgentReadRequest(input);
  const result = request.id
    ? await detail(ctx, request)
    : await list(ctx, request);
  assertResponseBound(result);
  return result;
}

async function detail(ctx: QueryCtx, request: AgentReadRequest) {
  const table = tableFor(request.resource);
  const id = ctx.db.normalizeId(table, request.id!);
  const document = id ? await ctx.db.get(id) as Doc | null : null;
  if (!document) throw new Error("RESOURCE_NOT_FOUND: stable record ID was not found.");
  return {
    resource: request.resource,
    item: await project(ctx, request.resource, document, true),
  };
}

async function list(ctx: QueryCtx, request: AgentReadRequest) {
  let documents = await boundedCollect(ctx, request.resource);
  documents = documents.filter((document) => matchesFilters(document, request));
  documents.sort((first, second) => {
    const updated = numberField(second, "updatedAt") - numberField(first, "updatedAt");
    return updated || String(first._id).localeCompare(String(second._id));
  });
  const pageDocuments = documents.slice(request.cursor, request.cursor + request.limit);
  const hasMore = request.cursor + request.limit < documents.length;
  const relations = await listRelations(ctx, request.resource);
  return {
    resource: request.resource,
    items: await Promise.all(pageDocuments.map((document) =>
      project(ctx, request.resource, document, false, relations),
    )),
    page: {
      limit: request.limit,
      cursor: request.cursor,
      nextCursor: hasMore ? String(request.cursor + request.limit) : null,
      count: pageDocuments.length,
      hasMore,
    },
  };
}

async function boundedCollect(ctx: QueryCtx, resource: AgentReadResource) {
  const documents = await ctx.db
    .query(tableFor(resource))
    .take(AGENT_READ_LIMITS.maxScan + 1) as Doc[];
  if (documents.length > AGENT_READ_LIMITS.maxScan) {
    throw new Error("RESPONSE_TOO_LARGE: resource scan exceeds the supported bound.");
  }
  return documents;
}

function matchesFilters(document: Doc, request: AgentReadRequest) {
  if (request.kind && stringField(document, "kind") !== request.kind) return false;
  if (request.status && stringField(document, "status") !== request.status) return false;
  if (request.seriesId && idField(document, "seriesId") !== request.seriesId) return false;
  if (request.storyId && idField(document, "storyId") !== request.storyId) return false;
  if (
    request.tagId
    && !idsField(document, "tagIds").includes(request.tagId)
    && !idsField(document, "warningTagIds").includes(request.tagId)
  ) return false;
  if (!request.search) return true;
  const needle = request.search.toLocaleLowerCase();
  return searchFields(request.resource).some((field) =>
    stringField(document, field).toLocaleLowerCase().includes(needle),
  );
}

function project(
  ctx: QueryCtx,
  resource: AgentReadResource,
  document: Doc,
  includeProse: boolean,
  relations?: ListRelations,
) {
  if (resource === "taxonomy") return taxonomyProjection(ctx, document, relations?.stories);
  if (resource === "series") return seriesProjection(ctx, document, relations?.stories);
  if (resource === "stories") return storyProjection(ctx, document, relations?.chapters);
  return chapterProjection(ctx, document, includeProse);
}

async function taxonomyProjection(ctx: QueryCtx, tag: Doc, listStories?: Doc[]) {
  const stories = listStories
    ? boundedRelationships(listStories.filter((story) => storyHasTag(story, String(tag._id))))
    : await relatedStoriesForTag(ctx, String(tag._id));
  return {
    id: String(tag._id),
    revision: revision(tag),
    kind: stringField(tag, "kind"),
    name: stringField(tag, "name"),
    slug: stringField(tag, "slug"),
    description: optionalString(tag, "description") ?? null,
    authorNote: optionalString(tag, "authorNote") ?? null,
    storyIds: stories.items.map((story) => String(story._id)),
    relatedCount: stories.total,
    relationshipsTruncated: stories.truncated,
    createdAt: numberField(tag, "createdAt"),
    updatedAt: numberField(tag, "updatedAt"),
  };
}

async function seriesProjection(ctx: QueryCtx, series: Doc, listStories?: Doc[]) {
  const stories = listStories
    ? boundedRelationships(listStories.filter((story) => idField(story, "seriesId") === String(series._id)))
    : await relatedByIndex(ctx, "stories", "by_series", "seriesId", series._id);
  return {
    id: String(series._id),
    revision: revision(series),
    title: stringField(series, "title"),
    slug: stringField(series, "slug"),
    description: optionalString(series, "description") ?? null,
    status: stringField(series, "status"),
    sortOrder: optionalNumber(series, "sortOrder") ?? null,
    storyIds: stories.items.map((story) => String(story._id)),
    relatedCount: stories.total,
    relationshipsTruncated: stories.truncated,
    createdAt: numberField(series, "createdAt"),
    updatedAt: numberField(series, "updatedAt"),
  };
}

async function storyProjection(ctx: QueryCtx, story: Doc, listChapters?: Doc[]) {
  const chapters = listChapters
    ? boundedRelationships(listChapters.filter((chapter) => idField(chapter, "storyId") === String(story._id)))
    : await relatedByIndex(ctx, "chapters", "by_story_order", "storyId", story._id);
  return {
    id: String(story._id),
    revision: revision(story),
    seriesId: idField(story, "seriesId") ?? null,
    title: stringField(story, "title"),
    slug: stringField(story, "slug"),
    subtitle: optionalString(story, "subtitle") ?? null,
    synopsis: stringField(story, "synopsis"),
    status: stringField(story, "status"),
    featured: story.featured === true,
    tagIds: idsField(story, "tagIds"),
    warningTagIds: idsField(story, "warningTagIds"),
    chapterIds: chapters.items
      .sort((a, b) => numberField(a, "sortOrder") - numberField(b, "sortOrder"))
      .map((chapter) => String(chapter._id)),
    sortOrder: optionalNumber(story, "sortOrder") ?? null,
    publishedAt: optionalNumber(story, "publishedAt") ?? null,
    latestPublishedAt: optionalNumber(story, "latestPublishedAt") ?? null,
    relatedCount: chapters.total,
    relationshipsTruncated: chapters.truncated,
    createdAt: numberField(story, "createdAt"),
    updatedAt: numberField(story, "updatedAt"),
  };
}

async function chapterProjection(ctx: QueryCtx, chapter: Doc, includeProse: boolean) {
  const projection = {
    id: String(chapter._id),
    revision: revision(chapter),
    storyId: idField(chapter, "storyId"),
    title: stringField(chapter, "title"),
    slug: stringField(chapter, "slug"),
    summary: optionalString(chapter, "summary") ?? null,
    status: stringField(chapter, "status"),
    sortOrder: numberField(chapter, "sortOrder"),
    wordCount: optionalNumber(chapter, "wordCount") ?? null,
    scheduledFor: optionalNumber(chapter, "scheduledFor") ?? null,
    publishedAt: optionalNumber(chapter, "publishedAt") ?? null,
    createdAt: numberField(chapter, "createdAt"),
    updatedAt: numberField(chapter, "updatedAt"),
  };
  if (!includeProse) return projection;
  const blocks = await ctx.db
    .query("chapterBlocks")
    .withIndex("by_chapter_order", (query) => query.eq("chapterId", chapter._id))
    .take(AGENT_READ_LIMITS.maxChapterBlocks + 1) as Doc[];
  if (blocks.length > AGENT_READ_LIMITS.maxChapterBlocks) {
    throw new Error("CHAPTER_PROSE_LIMIT_EXCEEDED: chapter has too many prose blocks.");
  }
  const bodyMarkdown = blocksToMarkdown(blocks
    .sort((a, b) => numberField(a, "sortOrder") - numberField(b, "sortOrder"))
    .map(blockProjection));
  if (new TextEncoder().encode(bodyMarkdown).length > AGENT_READ_LIMITS.maxMarkdownBytes) {
    throw new Error("CHAPTER_PROSE_LIMIT_EXCEEDED: chapter Markdown exceeds the supported bound.");
  }
  return { ...projection, bodyMarkdown };
}

async function relatedStoriesForTag(ctx: QueryCtx, tagId: string) {
  const documents = await ctx.db.query("stories").take(AGENT_READ_LIMITS.maxScan + 1) as Doc[];
  if (documents.length > AGENT_READ_LIMITS.maxScan) {
    throw new Error("RESPONSE_TOO_LARGE: story relationship scan exceeds the supported bound.");
  }
  const matches = documents.filter((story) => storyHasTag(story, tagId));
  return boundedRelationships(matches);
}

async function listRelations(ctx: QueryCtx, resource: AgentReadResource): Promise<ListRelations> {
  if (resource === "taxonomy" || resource === "series") {
    return { stories: await boundedCollect(ctx, "stories") };
  }
  if (resource === "stories") {
    return { chapters: await boundedCollect(ctx, "chapters") };
  }
  return {};
}

function storyHasTag(story: Doc, tagId: string) {
  return idsField(story, "tagIds").includes(tagId)
    || idsField(story, "warningTagIds").includes(tagId);
}

async function relatedByIndex(
  ctx: QueryCtx,
  table: "stories" | "chapters",
  index: "by_series" | "by_story_order",
  field: "seriesId" | "storyId",
  id: GenericId<string>,
) {
  const documents = await ctx.db
    .query(table)
    .withIndex(index, (query) => query.eq(field, id))
    .take(AGENT_READ_LIMITS.maxRelationshipItems + 1) as Doc[];
  return boundedRelationships(documents);
}

function boundedRelationships(documents: Doc[]) {
  const truncated = documents.length > AGENT_READ_LIMITS.maxRelationshipItems;
  return {
    items: documents.slice(0, AGENT_READ_LIMITS.maxRelationshipItems),
    total: truncated ? AGENT_READ_LIMITS.maxRelationshipItems + 1 : documents.length,
    truncated,
  };
}

function blockProjection(block: Doc): SerializedChapterBlock {
  if (stringField(block, "kind") === "sceneBreak") return { type: "sceneBreak" };
  const spans = richTextSpans(block.spans);
  const text = spans?.map((span) => span.text).join("") ?? stringField(block, "text");
  return stringField(block, "kind") === "blockquote"
    ? { type: "blockquote", text, ...(spans?.length ? { spans } : {}) }
    : { type: "paragraph", text, ...(spans?.length ? { spans } : {}) };
}

function richTextSpans(value: unknown): RichTextSpan[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object") return [];
    const span = candidate as { text?: unknown; marks?: unknown };
    if (typeof span.text !== "string") return [];
    const marks = Array.isArray(span.marks)
      ? span.marks.filter((mark): mark is "bold" | "italic" =>
          mark === "bold" || mark === "italic",
        )
      : undefined;
    return [marks?.length ? { text: span.text, marks } : { text: span.text }];
  });
}

function assertResponseBound(value: unknown) {
  if (new TextEncoder().encode(JSON.stringify(value)).length > AGENT_READ_LIMITS.maxResponseBytes) {
    throw new Error("RESPONSE_TOO_LARGE: response exceeds the supported byte bound.");
  }
}

function tableFor(resource: AgentReadResource) {
  return resource === "taxonomy" ? "tags" : resource;
}

function searchFields(resource: AgentReadResource) {
  if (resource === "taxonomy") return ["name", "slug", "description", "authorNote"];
  if (resource === "series") return ["title", "slug", "description"];
  if (resource === "stories") return ["title", "slug", "subtitle", "synopsis"];
  return ["title", "slug", "summary"];
}

function revision(document: Doc) {
  return Math.max(0, Math.floor(optionalNumber(document, "revision") ?? 0));
}

function stringField(document: Doc, field: string) {
  return typeof document[field] === "string" ? document[field] as string : "";
}

function optionalString(document: Doc, field: string) {
  return typeof document[field] === "string" ? document[field] as string : undefined;
}

function numberField(document: Doc, field: string) {
  return typeof document[field] === "number" ? document[field] as number : 0;
}

function optionalNumber(document: Doc, field: string) {
  return typeof document[field] === "number" ? document[field] as number : undefined;
}

function idField(document: Doc, field: string) {
  return typeof document[field] === "string" ? document[field] as string : undefined;
}

function idsField(document: Doc, field: string) {
  return Array.isArray(document[field]) ? (document[field] as unknown[]).map(String) : [];
}
