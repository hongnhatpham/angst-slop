import {
  EDITORIAL_MARKDOWN_LIMITS,
  EditorialMarkdownError,
  normalizeEditorialMarkdown,
} from "./editorial-markdown";

export const AGENT_WRITE_SCHEMA_VERSION = 1;
export const AGENT_WRITE_COMMANDS = [
  "taxonomy.ensure",
  "taxonomy.create",
  "taxonomy.update",
  "series.create",
  "series.update",
  "story.create",
  "story.update",
  "story.setRelationships",
  "chapter.createDraft",
  "chapter.updateContent",
  "chapter.reorder",
] as const;

export type AgentWriteCommandName = (typeof AGENT_WRITE_COMMANDS)[number];
export type AgentResourceType = "taxonomy" | "series" | "story" | "chapter";
export type StableResourceRef = { id: string };
export type ResourceRef = StableResourceRef | { clientRef: string };

export const AGENT_WRITE_LIMITS = {
  requestBytes: 250_000,
  maxOperations: 25,
  maxOperationIdBytes: 80,
  maxClientRefBytes: 64,
  maxDependenciesPerOperation: 25,
  maxReferences: 150,
  maxRelationships: 100,
  maxTitleBytes: 500,
  maxSlugBytes: 120,
  maxShortTextBytes: 2_000,
  maxLongTextBytes: 30_000,
  maxMarkdownBytes: EDITORIAL_MARKDOWN_LIMITS.markdownBytes,
  maxPackageBlocks: EDITORIAL_MARKDOWN_LIMITS.blocks,
  maxMarkdownBlocks: EDITORIAL_MARKDOWN_LIMITS.blocks,
  maxLabelBytes: 500,
} as const;

export const AGENT_WRITE_ERROR_CODES = [
  "INVALID_ENVELOPE",
  "UNKNOWN_FIELD",
  "UNSUPPORTED_SCHEMA_VERSION",
  "INVALID_IDEMPOTENCY_KEY",
  "INVALID_LABEL",
  "INVALID_MODE",
  "INVALID_COMMAND",
  "INVALID_FIELD",
  "INVALID_REFERENCE",
  "INCOMPATIBLE_REFERENCE",
  "EXPECTED_REVISION_REQUIRED",
  "LIMIT_EXCEEDED",
  "INVALID_MARKDOWN",
  "DUPLICATE_TARGET",
  "DUPLICATE_OPERATION_ID",
  "DUPLICATE_CLIENT_REF",
  "DEPENDENCY_NOT_FOUND",
  "SELF_DEPENDENCY",
  "DEPENDENCY_CYCLE",
] as const;

export type AgentWriteErrorCode = (typeof AGENT_WRITE_ERROR_CODES)[number];

export class AgentWriteContractError extends Error {
  constructor(readonly code: AgentWriteErrorCode, message: string) {
    super(`${code}: ${message}`);
  }
}

type TaxonomyKind = "genre" | "trope" | "warning";
type TaxonomyCreateInput = {
  kind: TaxonomyKind;
  name: string;
  slug: string;
  description?: string;
  authorNote?: string;
};
type TaxonomyUpdateInput = {
  target: StableResourceRef;
  expectedRevision: number;
  name?: string;
  slug?: string;
  description?: string;
  authorNote?: string;
};
type SeriesCreateInput = { title: string; slug: string; description?: string };
type SeriesUpdateInput = {
  target: StableResourceRef;
  expectedRevision: number;
  title?: string;
  slug?: string;
  description?: string;
};
type StoryCreateInput = {
  title: string;
  slug: string;
  subtitle?: string;
  synopsis: string;
  featured?: boolean;
  series?: ResourceRef | null;
  tags?: ResourceRef[];
  warnings?: ResourceRef[];
};
type StoryUpdateInput = {
  target: StableResourceRef;
  expectedRevision: number;
  title?: string;
  slug?: string;
  subtitle?: string;
  synopsis?: string;
  featured?: boolean;
};
type StoryRelationshipsInput = {
  story: StableResourceRef;
  expectedRevision: number;
  series: ResourceRef | null;
  tags: ResourceRef[];
  warnings: ResourceRef[];
};
type ChapterCreateInput = {
  story: ResourceRef;
  title: string;
  slug: string;
  summary?: string;
  bodyMarkdown: string;
};
type ChapterUpdateInput = {
  target: StableResourceRef;
  expectedRevision: number;
  title?: string;
  slug?: string;
  summary?: string;
  bodyMarkdown?: string;
};
type ChapterOrderEntry = { chapter: StableResourceRef; expectedRevision: number };
type ChapterReorderInput = { story: StableResourceRef; chapters: ChapterOrderEntry[] };

export type AgentWriteCommand =
  | { type: "taxonomy.ensure"; input: TaxonomyCreateInput }
  | { type: "taxonomy.create"; input: TaxonomyCreateInput }
  | { type: "taxonomy.update"; input: TaxonomyUpdateInput }
  | { type: "series.create"; input: SeriesCreateInput }
  | { type: "series.update"; input: SeriesUpdateInput }
  | { type: "story.create"; input: StoryCreateInput }
  | { type: "story.update"; input: StoryUpdateInput }
  | { type: "story.setRelationships"; input: StoryRelationshipsInput }
  | { type: "chapter.createDraft"; input: ChapterCreateInput }
  | { type: "chapter.updateContent"; input: ChapterUpdateInput }
  | { type: "chapter.reorder"; input: ChapterReorderInput };

export type AgentCommandEnvelope = {
  schemaVersion: 1;
  label: string;
  idempotencyKey: string;
  command: AgentWriteCommand;
};

export type AgentPackageOperation = {
  operationId: string;
  clientRef?: string;
  dependsOn: string[];
  command: AgentWriteCommand;
};

export type AgentContentPackage = {
  schemaVersion: 1;
  label: string;
  idempotencyKey: string;
  mode: "execute" | "stage";
  operations: AgentPackageOperation[];
};

type TypedReference = { clientRef?: string; expectedType: AgentResourceType };
type ParsedCommand = { command: AgentWriteCommand; refs: TypedReference[] };
type ParsedOperation = AgentPackageOperation & { refs: TypedReference[]; originalIndex: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SYMBOL = /^[a-z][a-z0-9_-]*$/;

export function parseAgentCommandEnvelope(input: unknown): AgentCommandEnvelope {
  assertRequestBound(input);
  const root = strictObject(input, ["schemaVersion", "label", "idempotencyKey", "command"]);
  const common = parseCommonEnvelope(root);
  const parsed = parseCommand(root.command);
  if (parsed.refs.some((ref) => ref.clientRef !== undefined)) {
    fail("INVALID_REFERENCE", "single commands cannot use package client references.");
  }
  return { ...common, command: parsed.command };
}

export function parseAgentContentPackage(input: unknown): AgentContentPackage {
  assertRequestBound(input);
  const root = strictObject(input, [
    "schemaVersion", "label", "idempotencyKey", "mode", "operations",
  ]);
  const common = parseCommonEnvelope(root);
  if (root.mode !== "execute" && root.mode !== "stage") {
    fail("INVALID_MODE", "mode must be execute or stage.");
  }
  if (!Array.isArray(root.operations) || root.operations.length === 0) {
    fail("INVALID_COMMAND", "operations must be a non-empty array.");
  }
  if (root.operations.length > AGENT_WRITE_LIMITS.maxOperations) {
    fail("LIMIT_EXCEEDED", `packages support at most ${AGENT_WRITE_LIMITS.maxOperations} operations.`);
  }

  const operations = root.operations.map((value, index) => parseOperation(value, index));
  const operationById = new Map<string, ParsedOperation>();
  const producerByRef = new Map<string, { operationId: string; resource: AgentResourceType }>();
  const writeTargets = new Set<string>();
  for (const operation of operations) {
    if (operationById.has(operation.operationId)) {
      fail("DUPLICATE_OPERATION_ID", `${operation.operationId} is duplicated.`);
    }
    operationById.set(operation.operationId, operation);
    if (operation.clientRef) {
      if (producerByRef.has(operation.clientRef)) {
        fail("DUPLICATE_CLIENT_REF", `${operation.clientRef} is duplicated.`);
      }
      const resource = producedResource(operation.command.type);
      if (!resource) {
        fail("INVALID_REFERENCE", `${operation.command.type} cannot declare a clientRef.`);
      }
      producerByRef.set(operation.clientRef, { operationId: operation.operationId, resource });
    }
    for (const target of stableWriteTargets(operation.command)) {
      if (writeTargets.has(target)) {
        fail("DUPLICATE_TARGET", `${target} is changed more than once in one package.`);
      }
      writeTargets.add(target);
    }
  }

  let referenceCount = 0;
  for (const operation of operations) {
    const dependencies = new Set(operation.dependsOn);
    for (const dependency of dependencies) {
      if (dependency === operation.operationId) {
        fail("SELF_DEPENDENCY", `${operation.operationId} depends on itself.`);
      }
      if (!operationById.has(dependency)) {
        fail("DEPENDENCY_NOT_FOUND", `${dependency} does not identify a package operation.`);
      }
    }
    for (const ref of operation.refs) {
      referenceCount += 1;
      if (!ref.clientRef) continue;
      const producer = producerByRef.get(ref.clientRef);
      if (!producer) {
        fail("INVALID_REFERENCE", `${ref.clientRef} has no package producer.`);
      }
      if (producer.resource !== ref.expectedType) {
        fail(
          "INCOMPATIBLE_REFERENCE",
          `${ref.clientRef} produces ${producer.resource}, not ${ref.expectedType}.`,
        );
      }
      if (producer.operationId === operation.operationId) {
        fail("SELF_DEPENDENCY", `${operation.operationId} references its own output.`);
      }
      dependencies.add(producer.operationId);
    }
    if (dependencies.size > AGENT_WRITE_LIMITS.maxDependenciesPerOperation) {
      fail("LIMIT_EXCEEDED", `${operation.operationId} has too many dependencies.`);
    }
    operation.dependsOn = [...dependencies].sort();
  }
  if (referenceCount > AGENT_WRITE_LIMITS.maxReferences) {
    fail("LIMIT_EXCEEDED", "package contains too many references.");
  }
  const packageBlocks = operations.reduce(
    (total, operation) => total + commandBlockCount(operation.command),
    0,
  );
  if (packageBlocks > AGENT_WRITE_LIMITS.maxPackageBlocks) {
    fail("LIMIT_EXCEEDED", "package contains too many normalized prose blocks.");
  }

  return {
    ...common,
    mode: root.mode,
    operations: topologicalOrder(operations).map(({ refs: _refs, originalIndex: _index, ...operation }) =>
      operation),
  };
}

function parseOperation(value: unknown, originalIndex: number): ParsedOperation {
  const item = strictObject(value, ["operationId", "clientRef", "dependsOn", "command"]);
  const operationId = symbol(item.operationId, "operationId", AGENT_WRITE_LIMITS.maxOperationIdBytes);
  const clientRef = item.clientRef === undefined
    ? undefined
    : symbol(item.clientRef, "clientRef", AGENT_WRITE_LIMITS.maxClientRefBytes);
  const dependsOn = item.dependsOn === undefined
    ? []
    : stringList(item.dependsOn, "dependsOn", AGENT_WRITE_LIMITS.maxDependenciesPerOperation)
      .map((dependency) => symbol(dependency, "dependency", AGENT_WRITE_LIMITS.maxOperationIdBytes));
  if (new Set(dependsOn).size !== dependsOn.length) {
    fail("INVALID_FIELD", `${operationId} contains duplicate dependencies.`);
  }
  const parsed = parseCommand(item.command);
  return {
    operationId,
    ...(clientRef ? { clientRef } : {}),
    dependsOn,
    command: parsed.command,
    refs: parsed.refs,
    originalIndex,
  };
}

function parseCommand(value: unknown): ParsedCommand {
  const command = strictObject(value, ["type", "input"]);
  if (
    typeof command.type !== "string"
    || !(AGENT_WRITE_COMMANDS as readonly string[]).includes(command.type)
  ) {
    fail("INVALID_COMMAND", "command type is not supported.");
  }
  const type = command.type as AgentWriteCommandName;
  if (type === "taxonomy.ensure" || type === "taxonomy.create") {
    return { command: { type, input: parseTaxonomyCreate(command.input) }, refs: [] };
  }
  if (type === "taxonomy.update") return parseTaxonomyUpdate(command.input);
  if (type === "series.create") {
    return { command: { type, input: parseSeriesCreate(command.input) }, refs: [] };
  }
  if (type === "series.update") return parseSeriesUpdate(command.input);
  if (type === "story.create") {
    return parseStoryCreate(command.input);
  }
  if (type === "story.update") return parseStoryUpdate(command.input);
  if (type === "story.setRelationships") return parseStoryRelationships(command.input);
  if (type === "chapter.createDraft") return parseChapterCreate(command.input);
  if (type === "chapter.updateContent") return parseChapterUpdate(command.input);
  return parseChapterReorder(command.input);
}

function parseTaxonomyCreate(value: unknown): TaxonomyCreateInput {
  const input = strictObject(value, ["kind", "name", "slug", "description", "authorNote"]);
  if (input.kind !== "genre" && input.kind !== "trope" && input.kind !== "warning") {
    fail("INVALID_FIELD", "taxonomy kind must be genre, trope, or warning.");
  }
  return cleanUndefined({
    kind: input.kind,
    name: requiredText(input.name, "name", AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: requiredSlug(input.slug),
    description: optionalText(input.description, "description", AGENT_WRITE_LIMITS.maxLongTextBytes),
    authorNote: optionalText(input.authorNote, "authorNote", AGENT_WRITE_LIMITS.maxLongTextBytes),
  }) as TaxonomyCreateInput;
}

function parseTaxonomyUpdate(value: unknown): ParsedCommand {
  const input = strictObject(value, [
    "target", "expectedRevision", "name", "slug", "description", "authorNote",
  ]);
  const refs: TypedReference[] = [];
  const target = stableResourceRef(input.target, "taxonomy", refs);
  const output = cleanUndefined({
    target,
    expectedRevision: expectedRevision(input.expectedRevision, target),
    name: optionalRequiredText(input.name, "name", AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: optionalSlug(input.slug),
    description: optionalText(input.description, "description", AGENT_WRITE_LIMITS.maxLongTextBytes),
    authorNote: optionalText(input.authorNote, "authorNote", AGENT_WRITE_LIMITS.maxLongTextBytes),
  }) as TaxonomyUpdateInput;
  assertPatch(output, ["target", "expectedRevision"]);
  return { command: { type: "taxonomy.update", input: output }, refs };
}

function parseSeriesCreate(value: unknown): SeriesCreateInput {
  const input = strictObject(value, ["title", "slug", "description"]);
  return cleanUndefined({
    title: requiredText(input.title, "title", AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: requiredSlug(input.slug),
    description: optionalText(input.description, "description", AGENT_WRITE_LIMITS.maxLongTextBytes),
  }) as SeriesCreateInput;
}

function parseSeriesUpdate(value: unknown): ParsedCommand {
  const input = strictObject(value, ["target", "expectedRevision", "title", "slug", "description"]);
  const refs: TypedReference[] = [];
  const target = stableResourceRef(input.target, "series", refs);
  const output = cleanUndefined({
    target,
    expectedRevision: expectedRevision(input.expectedRevision, target),
    title: optionalRequiredText(input.title, "title", AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: optionalSlug(input.slug),
    description: optionalText(input.description, "description", AGENT_WRITE_LIMITS.maxLongTextBytes),
  }) as SeriesUpdateInput;
  assertPatch(output, ["target", "expectedRevision"]);
  return { command: { type: "series.update", input: output }, refs };
}

function parseStoryCreate(value: unknown): ParsedCommand {
  const input = strictObject(value, [
    "title", "slug", "subtitle", "synopsis", "featured", "series", "tags", "warnings",
  ]);
  const refs: TypedReference[] = [];
  const tags = input.tags === undefined
    ? undefined
    : relationshipRefs(input.tags, "taxonomy", refs, "tags");
  const warnings = input.warnings === undefined
    ? undefined
    : relationshipRefs(input.warnings, "taxonomy", refs, "warnings");
  if ((tags?.length ?? 0) + (warnings?.length ?? 0) > AGENT_WRITE_LIMITS.maxRelationships) {
    fail("LIMIT_EXCEEDED", "story relationships exceed the supported bound.");
  }
  const series = input.series === undefined
    ? undefined
    : input.series === null ? null : resourceRef(input.series, "series", refs);
  return {
    command: {
      type: "story.create",
      input: cleanUndefined({
        title: requiredText(input.title, "title", AGENT_WRITE_LIMITS.maxTitleBytes),
        slug: requiredSlug(input.slug),
        subtitle: optionalText(input.subtitle, "subtitle", AGENT_WRITE_LIMITS.maxShortTextBytes),
        synopsis: requiredText(input.synopsis, "synopsis", AGENT_WRITE_LIMITS.maxLongTextBytes),
        featured: optionalBoolean(input.featured, "featured"),
        series,
        tags,
        warnings,
      }) as StoryCreateInput,
    },
    refs,
  };
}

function parseStoryUpdate(value: unknown): ParsedCommand {
  const input = strictObject(value, [
    "target", "expectedRevision", "title", "slug", "subtitle", "synopsis", "featured",
  ]);
  const refs: TypedReference[] = [];
  const target = stableResourceRef(input.target, "story", refs);
  const output = cleanUndefined({
    target,
    expectedRevision: expectedRevision(input.expectedRevision, target),
    title: optionalRequiredText(input.title, "title", AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: optionalSlug(input.slug),
    subtitle: optionalText(input.subtitle, "subtitle", AGENT_WRITE_LIMITS.maxShortTextBytes),
    synopsis: optionalRequiredText(input.synopsis, "synopsis", AGENT_WRITE_LIMITS.maxLongTextBytes),
    featured: optionalBoolean(input.featured, "featured"),
  }) as StoryUpdateInput;
  assertPatch(output, ["target", "expectedRevision"]);
  return { command: { type: "story.update", input: output }, refs };
}

function parseStoryRelationships(value: unknown): ParsedCommand {
  const input = strictObject(value, [
    "story", "expectedRevision", "series", "tags", "warnings",
  ]);
  const refs: TypedReference[] = [];
  const story = stableResourceRef(input.story, "story", refs);
  const tags = relationshipRefs(input.tags, "taxonomy", refs, "tags");
  const warnings = relationshipRefs(input.warnings, "taxonomy", refs, "warnings");
  if (tags.length + warnings.length > AGENT_WRITE_LIMITS.maxRelationships) {
    fail("LIMIT_EXCEEDED", "story relationships exceed the supported bound.");
  }
  const series = input.series === null ? null : resourceRef(input.series, "series", refs);
  return {
    command: {
      type: "story.setRelationships",
      input: cleanUndefined({
        story,
        expectedRevision: expectedRevision(input.expectedRevision, story),
        series,
        tags,
        warnings,
      }) as StoryRelationshipsInput,
    },
    refs,
  };
}

function parseChapterCreate(value: unknown): ParsedCommand {
  const input = strictObject(value, ["story", "title", "slug", "summary", "bodyMarkdown"]);
  const refs: TypedReference[] = [];
  return {
    command: {
      type: "chapter.createDraft",
      input: cleanUndefined({
        story: resourceRef(input.story, "story", refs),
        title: requiredText(input.title, "title", AGENT_WRITE_LIMITS.maxTitleBytes),
        slug: requiredSlug(input.slug),
        summary: optionalText(input.summary, "summary", AGENT_WRITE_LIMITS.maxShortTextBytes),
        bodyMarkdown: markdown(input.bodyMarkdown),
      }) as ChapterCreateInput,
    },
    refs,
  };
}

function parseChapterUpdate(value: unknown): ParsedCommand {
  const input = strictObject(value, [
    "target", "expectedRevision", "title", "slug", "summary", "bodyMarkdown",
  ]);
  const refs: TypedReference[] = [];
  const target = stableResourceRef(input.target, "chapter", refs);
  const output = cleanUndefined({
    target,
    expectedRevision: expectedRevision(input.expectedRevision, target),
    title: optionalRequiredText(input.title, "title", AGENT_WRITE_LIMITS.maxTitleBytes),
    slug: optionalSlug(input.slug),
    summary: optionalText(input.summary, "summary", AGENT_WRITE_LIMITS.maxShortTextBytes),
    bodyMarkdown: input.bodyMarkdown === undefined ? undefined : markdown(input.bodyMarkdown),
  }) as ChapterUpdateInput;
  assertPatch(output, ["target", "expectedRevision"]);
  return { command: { type: "chapter.updateContent", input: output }, refs };
}

function parseChapterReorder(value: unknown): ParsedCommand {
  const input = strictObject(value, ["story", "chapters"]);
  const refs: TypedReference[] = [];
  const story = stableResourceRef(input.story, "story", refs);
  if (!Array.isArray(input.chapters) || input.chapters.length === 0) {
    fail("INVALID_FIELD", "chapters must be a non-empty array.");
  }
  if (input.chapters.length > AGENT_WRITE_LIMITS.maxRelationships) {
    fail("LIMIT_EXCEEDED", "chapter order exceeds the supported bound.");
  }
  const chapters = input.chapters.map((value) => {
    const item = strictObject(value, ["chapter", "expectedRevision"]);
    const chapter = stableResourceRef(item.chapter, "chapter", refs);
    return cleanUndefined({
      chapter,
      expectedRevision: expectedRevision(item.expectedRevision, chapter),
    }) as ChapterOrderEntry;
  });
  const keys = chapters.map((item) => refKey(item.chapter));
  if (new Set(keys).size !== keys.length) {
    fail("INVALID_FIELD", "chapter order contains duplicate references.");
  }
  return { command: { type: "chapter.reorder", input: { story, chapters } }, refs };
}

function resourceRef(
  value: unknown,
  expectedType: AgentResourceType,
  refs: TypedReference[],
): ResourceRef {
  const input = strictObject(value, ["id", "clientRef"]);
  const keys = Object.keys(input);
  if (keys.length !== 1) fail("INVALID_REFERENCE", "reference must contain exactly id or clientRef.");
  if ("id" in input) {
    refs.push({ expectedType });
    return { id: requiredText(input.id, "id", AGENT_WRITE_LIMITS.maxShortTextBytes) };
  }
  const clientRef = symbol(input.clientRef, "clientRef", AGENT_WRITE_LIMITS.maxClientRefBytes);
  refs.push({ clientRef, expectedType });
  return { clientRef };
}

function stableResourceRef(
  value: unknown,
  expectedType: AgentResourceType,
  refs: TypedReference[],
): { id: string } {
  const reference = resourceRef(value, expectedType, refs);
  if ("clientRef" in reference) {
    fail("INVALID_REFERENCE", `${expectedType} mutation targets must use a stable ID.`);
  }
  return reference;
}

function relationshipRefs(
  value: unknown,
  expectedType: AgentResourceType,
  refs: TypedReference[],
  field: string,
) {
  if (!Array.isArray(value)) fail("INVALID_FIELD", `${field} must be an array.`);
  if (value.length > AGENT_WRITE_LIMITS.maxRelationships) {
    fail("LIMIT_EXCEEDED", `${field} exceeds the relationship bound.`);
  }
  const parsed = value.map((item) => resourceRef(item, expectedType, refs));
  if (new Set(parsed.map(refKey)).size !== parsed.length) {
    fail("INVALID_FIELD", `${field} contains duplicate references.`);
  }
  return parsed;
}

function expectedRevision(value: unknown, reference: ResourceRef) {
  if ("clientRef" in reference) {
    if (value !== undefined) {
      fail("INVALID_REFERENCE", "expectedRevision is not valid for a package clientRef.");
    }
    return undefined;
  }
  if (!Number.isInteger(value) || (value as number) < 0) {
    fail("EXPECTED_REVISION_REQUIRED", "stable ID updates require a non-negative expectedRevision.");
  }
  return value as number;
}

function topologicalOrder(operations: ParsedOperation[]) {
  const byId = new Map(operations.map((operation) => [operation.operationId, operation]));
  const remaining = new Map(operations.map((operation) => [
    operation.operationId,
    new Set(operation.dependsOn),
  ]));
  const output: ParsedOperation[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining.entries()]
      .filter(([, dependencies]) => dependencies.size === 0)
      .map(([operationId]) => operationId)
      .sort();
    if (ready.length === 0) fail("DEPENDENCY_CYCLE", "operation dependencies contain a cycle.");
    for (const operationId of ready) {
      output.push(byId.get(operationId)!);
      remaining.delete(operationId);
      for (const dependencies of remaining.values()) dependencies.delete(operationId);
    }
  }
  return output;
}

function producedResource(type: AgentWriteCommandName): AgentResourceType | null {
  if (type === "taxonomy.ensure" || type === "taxonomy.create") return "taxonomy";
  if (type === "series.create") return "series";
  if (type === "story.create") return "story";
  if (type === "chapter.createDraft") return "chapter";
  return null;
}

function commandBlockCount(command: AgentWriteCommand) {
  if (command.type !== "chapter.createDraft" && command.type !== "chapter.updateContent") {
    return 0;
  }
  const body = command.input.bodyMarkdown;
  return body === undefined ? 0 : normalizeEditorialMarkdown(body).blocks.length;
}

function stableWriteTargets(command: AgentWriteCommand) {
  if (command.type === "taxonomy.update") return [`taxonomy:${stableId(command.input.target)}`];
  if (command.type === "series.update") return [`series:${stableId(command.input.target)}`];
  if (command.type === "story.update" || command.type === "story.setRelationships") {
    const target = command.type === "story.update" ? command.input.target : command.input.story;
    return [`story:${stableId(target)}`];
  }
  if (command.type === "chapter.updateContent") {
    return [`chapter:${stableId(command.input.target)}`];
  }
  if (command.type === "chapter.reorder") {
    return command.input.chapters.map(({ chapter }) => `chapter:${stableId(chapter)}`);
  }
  return [];
}

function stableId(reference: ResourceRef) {
  if ("id" in reference) return reference.id;
  fail("INVALID_REFERENCE", "mutation targets must use stable IDs.");
}

function parseCommonEnvelope(root: Record<string, unknown>) {
  if (root.schemaVersion !== AGENT_WRITE_SCHEMA_VERSION) {
    fail("UNSUPPORTED_SCHEMA_VERSION", "schemaVersion must be 1.");
  }
  if (typeof root.idempotencyKey !== "string" || !UUID.test(root.idempotencyKey)) {
    fail("INVALID_IDEMPOTENCY_KEY", "idempotencyKey must be a UUID.");
  }
  if (typeof root.label !== "string" || !root.label.trim()) {
    fail("INVALID_LABEL", "label is required.");
  }
  const label = root.label.trim();
  assertTextBound(label, "label", AGENT_WRITE_LIMITS.maxLabelBytes);
  return {
    schemaVersion: 1 as const,
    label,
    idempotencyKey: root.idempotencyKey,
  };
}

function strictObject(value: unknown, allowed: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail("INVALID_ENVELOPE", "value must be an object.");
  }
  const object = value as Record<string, unknown>;
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) fail("UNKNOWN_FIELD", `${key} is not supported.`);
  }
  return object;
}

function assertPatch(value: Record<string, unknown>, metadata: readonly string[]) {
  if (!Object.keys(value).some((key) => !metadata.includes(key))) {
    fail("INVALID_FIELD", "update command must include at least one editable field.");
  }
}

function requiredText(value: unknown, field: string, maxBytes: number) {
  if (typeof value !== "string" || !value.trim()) fail("INVALID_FIELD", `${field} is required.`);
  const normalized = value.trim();
  assertTextBound(normalized, field, maxBytes);
  return normalized;
}

function optionalRequiredText(value: unknown, field: string, maxBytes: number) {
  return value === undefined ? undefined : requiredText(value, field, maxBytes);
}

function optionalText(value: unknown, field: string, maxBytes: number) {
  if (value === undefined) return undefined;
  if (typeof value !== "string") fail("INVALID_FIELD", `${field} must be text.`);
  const normalized = value.trim();
  assertTextBound(normalized, field, maxBytes);
  return normalized;
}

function requiredSlug(value: unknown) {
  const slug = requiredText(value, "slug", AGENT_WRITE_LIMITS.maxSlugBytes);
  if (!SLUG.test(slug)) fail("INVALID_FIELD", "slug must be lowercase hyphenated text.");
  return slug;
}

function optionalSlug(value: unknown) {
  return value === undefined ? undefined : requiredSlug(value);
}

function optionalBoolean(value: unknown, field: string) {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") fail("INVALID_FIELD", `${field} must be boolean.`);
  return value;
}

function markdown(value: unknown) {
  if (typeof value !== "string") fail("INVALID_MARKDOWN", "bodyMarkdown must be text.");
  try {
    return normalizeEditorialMarkdown(value).markdown;
  } catch (error) {
    if (error instanceof EditorialMarkdownError) {
      fail(error.code === "LIMIT_EXCEEDED" ? "LIMIT_EXCEEDED" : "INVALID_MARKDOWN", error.detail);
    }
    fail("INVALID_MARKDOWN", "invalid Markdown.");
  }
}

function symbol(value: unknown, field: string, maxBytes: number) {
  const normalized = requiredText(value, field, maxBytes);
  if (!SYMBOL.test(normalized)) {
    fail("INVALID_FIELD", `${field} must start with a letter and use lowercase letters, digits, _ or -.`);
  }
  return normalized;
}

function stringList(value: unknown, field: string, maxItems: number) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    fail("INVALID_FIELD", `${field} must be a string array.`);
  }
  if (value.length > maxItems) fail("LIMIT_EXCEEDED", `${field} contains too many items.`);
  return value as string[];
}

function assertRequestBound(value: unknown) {
  let encoded: string;
  try {
    encoded = JSON.stringify(value);
  } catch {
    fail("INVALID_ENVELOPE", "request must be JSON serializable.");
  }
  if (byteLength(encoded) > AGENT_WRITE_LIMITS.requestBytes) {
    fail("LIMIT_EXCEEDED", "request exceeds the UTF-8 byte bound.");
  }
}

function assertTextBound(value: string, field: string, maxBytes: number) {
  if (byteLength(value) > maxBytes) {
    fail("LIMIT_EXCEEDED", `${field} exceeds its UTF-8 byte bound.`);
  }
}

function byteLength(value: string) {
  return new TextEncoder().encode(value).length;
}

function refKey(reference: ResourceRef) {
  return "id" in reference ? `id:${reference.id}` : `ref:${reference.clientRef}`;
}

function cleanUndefined(value: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}

function fail(code: AgentWriteErrorCode, message: string): never {
  throw new AgentWriteContractError(code, message);
}
