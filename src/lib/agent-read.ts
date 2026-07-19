export const AGENT_READ_RESOURCES = [
  "taxonomy",
  "series",
  "stories",
  "chapters",
] as const;

export type AgentReadResource = (typeof AGENT_READ_RESOURCES)[number];

export const AGENT_READ_LIMITS = {
  defaultPageSize: 25,
  maxPageSize: 50,
  maxSearchLength: 80,
  maxCursorOffset: 500,
  maxScan: 500,
  maxRelationshipItems: 100,
  maxChapterBlocks: 1_000,
  maxMarkdownBytes: 160_000,
  maxRequestUrlBytes: 4_096,
  maxResponseBytes: 250_000,
} as const;

export type AgentReadRequest = {
  resource: AgentReadResource;
  id?: string;
  search?: string;
  limit: number;
  cursor: number;
  kind?: "genre" | "trope" | "warning";
  status?: string;
  seriesId?: string;
  storyId?: string;
  tagId?: string;
};

export const AGENT_READ_FILTERS: Record<AgentReadResource, readonly string[]> = {
  taxonomy: ["search", "limit", "cursor", "kind"],
  series: ["search", "limit", "cursor", "status"],
  stories: ["search", "limit", "cursor", "status", "seriesId", "tagId"],
  chapters: ["search", "limit", "cursor", "status", "storyId"],
};

export const AGENT_READ_STATUSES: Record<Exclude<AgentReadResource, "taxonomy">, readonly string[]> = {
  series: ["draft", "published", "hidden", "archived"],
  stories: ["draft", "ongoing", "completed", "hidden", "archived"],
  chapters: ["draft", "scheduled", "published", "hidden", "archived"],
};

export class AgentReadContractError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}: ${message}`);
  }
}

export function parseAgentReadRequest(input: unknown): AgentReadRequest {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    fail("INVALID_READ_REQUEST", "read request must be an object.");
  }
  const value = input as Record<string, unknown>;
  const resource = value.resource;
  if (
    typeof resource !== "string"
    || !(AGENT_READ_RESOURCES as readonly string[]).includes(resource)
  ) {
    fail("INVALID_RESOURCE", "resource is not supported.");
  }
  const typedResource = resource as AgentReadResource;
  const allowed = new Set(["resource", "id", ...AGENT_READ_FILTERS[typedResource]]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail("INVALID_QUERY", `${key} is not supported for ${typedResource}.`);
  }

  const id = optionalNonEmpty(value.id, "INVALID_RESOURCE_ID");
  const search = optionalNonEmpty(value.search, "INVALID_SEARCH")?.trim();
  if (search && search.length > AGENT_READ_LIMITS.maxSearchLength) {
    fail("SEARCH_TOO_LONG", `search is limited to ${AGENT_READ_LIMITS.maxSearchLength} characters.`);
  }
  if (id && Object.keys(value).some((key) => !["resource", "id"].includes(key))) {
    fail("INVALID_QUERY", "detail reads do not accept list filters.");
  }

  const limit = integer(value.limit, AGENT_READ_LIMITS.defaultPageSize);
  if (limit < 1 || limit > AGENT_READ_LIMITS.maxPageSize) {
    fail("INVALID_LIMIT", `limit must be 1-${AGENT_READ_LIMITS.maxPageSize}.`);
  }
  const cursor = integer(value.cursor, 0);
  if (cursor < 0 || cursor > AGENT_READ_LIMITS.maxCursorOffset) {
    fail("INVALID_CURSOR", `cursor must be 0-${AGENT_READ_LIMITS.maxCursorOffset}.`);
  }

  const kind = optionalNonEmpty(value.kind, "INVALID_TAXONOMY_KIND");
  if (kind && !["genre", "trope", "warning"].includes(kind)) {
    fail("INVALID_TAXONOMY_KIND", "kind must be genre, trope, or warning.");
  }
  const status = optionalNonEmpty(value.status, "INVALID_STATUS");
  if (status && (typedResource === "taxonomy" || !AGENT_READ_STATUSES[typedResource].includes(status))) {
    fail("INVALID_STATUS", `status is not supported for ${typedResource}.`);
  }

  return {
    resource: typedResource,
    ...(id ? { id } : {}),
    ...(search ? { search } : {}),
    limit,
    cursor,
    ...(kind ? { kind: kind as AgentReadRequest["kind"] } : {}),
    ...(status ? { status } : {}),
    ...(optionalNonEmpty(value.seriesId, "INVALID_RESOURCE_ID")
      ? { seriesId: value.seriesId as string }
      : {}),
    ...(optionalNonEmpty(value.storyId, "INVALID_RESOURCE_ID")
      ? { storyId: value.storyId as string }
      : {}),
    ...(optionalNonEmpty(value.tagId, "INVALID_RESOURCE_ID")
      ? { tagId: value.tagId as string }
      : {}),
  };
}

export function parseAgentReadUrl(url: URL, resource: AgentReadResource, id?: string) {
  if (new TextEncoder().encode(url.toString()).length > AGENT_READ_LIMITS.maxRequestUrlBytes) {
    fail("REQUEST_TOO_LARGE", `request URL is limited to ${AGENT_READ_LIMITS.maxRequestUrlBytes} bytes.`);
  }
  const input: Record<string, unknown> = { resource, ...(id ? { id } : {}) };
  for (const [key, value] of url.searchParams) {
    if (key in input) fail("INVALID_QUERY", `${key} may appear only once.`);
    input[key] = key === "limit" || key === "cursor" ? numericQuery(value, key) : value;
  }
  return parseAgentReadRequest(input);
}

function numericQuery(value: string, key: string) {
  if (!/^\d+$/.test(value)) fail(`INVALID_${key.toUpperCase()}`, `${key} must be an integer.`);
  return Number(value);
}

function integer(value: unknown, fallback: number) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value)) fail("INVALID_QUERY", "numeric query values must be integers.");
  return value as number;
}

function optionalNonEmpty(value: unknown, code: string) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) fail(code, "value must be non-empty text.");
  return value;
}

function fail(code: string, message: string): never {
  throw new AgentReadContractError(code, message);
}
