import { z } from "zod";
import { AGENT_WRITE_LIMITS, AGENT_WRITE_SCHEMA_VERSION } from "./agent-write";

const requiredText = (max: number) => z.string().min(1).max(max);
const optionalText = (max: number) => z.string().max(max).optional();
const slug = z.string().min(1).max(AGENT_WRITE_LIMITS.maxSlugBytes)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const revision = z.number().int().min(0);
const stableRef = z.object({ id: z.string().min(1) }).strict();
const clientRef = z.object({
  clientRef: z.string().max(AGENT_WRITE_LIMITS.maxClientRefBytes)
    .regex(/^[a-z][a-z0-9_-]*$/),
}).strict();
const packageRef = z.union([stableRef, clientRef]);
const markdown = z.string().min(1).max(AGENT_WRITE_LIMITS.maxMarkdownBytes)
  .describe(`Canonical editorial Markdown, at most ${AGENT_WRITE_LIMITS.maxMarkdownBlocks} blocks.`);

const taxonomyCreate = z.object({
  kind: z.enum(["genre", "trope", "warning"]),
  name: requiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
  slug,
  description: optionalText(AGENT_WRITE_LIMITS.maxLongTextBytes),
  authorNote: optionalText(AGENT_WRITE_LIMITS.maxLongTextBytes),
}).strict();
const taxonomyUpdate = z.object({
  target: stableRef,
  expectedRevision: revision,
  name: requiredText(AGENT_WRITE_LIMITS.maxTitleBytes).optional(),
  slug: slug.optional(),
  description: optionalText(AGENT_WRITE_LIMITS.maxLongTextBytes),
  authorNote: optionalText(AGENT_WRITE_LIMITS.maxLongTextBytes),
}).strict();
const seriesCreate = z.object({
  title: requiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
  slug,
  description: optionalText(AGENT_WRITE_LIMITS.maxLongTextBytes),
}).strict();
const seriesUpdate = z.object({
  target: stableRef,
  expectedRevision: revision,
  title: requiredText(AGENT_WRITE_LIMITS.maxTitleBytes).optional(),
  slug: slug.optional(),
  description: optionalText(AGENT_WRITE_LIMITS.maxLongTextBytes),
}).strict();
const storyUpdate = z.object({
  target: stableRef,
  expectedRevision: revision,
  title: requiredText(AGENT_WRITE_LIMITS.maxTitleBytes).optional(),
  slug: slug.optional(),
  subtitle: optionalText(AGENT_WRITE_LIMITS.maxShortTextBytes),
  synopsis: requiredText(AGENT_WRITE_LIMITS.maxLongTextBytes).optional(),
  featured: z.boolean().optional(),
}).strict();
const chapterUpdate = z.object({
  target: stableRef,
  expectedRevision: revision,
  title: requiredText(AGENT_WRITE_LIMITS.maxTitleBytes).optional(),
  slug: slug.optional(),
  summary: optionalText(AGENT_WRITE_LIMITS.maxShortTextBytes),
  bodyMarkdown: markdown.optional(),
}).strict();
const chapterReorder = z.object({
  story: stableRef,
  chapters: z.array(z.object({
    chapter: stableRef,
    expectedRevision: revision,
  }).strict()).min(1).max(AGENT_WRITE_LIMITS.maxRelationships),
}).strict();

function storyCreate(ref: typeof stableRef | typeof packageRef) {
  return z.object({
    title: requiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug,
    subtitle: optionalText(AGENT_WRITE_LIMITS.maxShortTextBytes),
    synopsis: requiredText(AGENT_WRITE_LIMITS.maxLongTextBytes),
    featured: z.boolean().optional(),
    series: ref.nullable().optional(),
    tags: z.array(ref).max(AGENT_WRITE_LIMITS.maxRelationships).optional(),
    warnings: z.array(ref).max(AGENT_WRITE_LIMITS.maxRelationships).optional(),
  }).strict();
}

function storyRelationships(ref: typeof stableRef | typeof packageRef) {
  return z.object({
    story: stableRef,
    expectedRevision: revision,
    series: ref.nullable(),
    tags: z.array(ref).max(AGENT_WRITE_LIMITS.maxRelationships),
    warnings: z.array(ref).max(AGENT_WRITE_LIMITS.maxRelationships),
  }).strict();
}

function chapterCreate(ref: typeof stableRef | typeof packageRef) {
  return z.object({
    story: ref,
    title: requiredText(AGENT_WRITE_LIMITS.maxTitleBytes),
    slug,
    summary: optionalText(AGENT_WRITE_LIMITS.maxShortTextBytes),
    bodyMarkdown: markdown,
  }).strict();
}

function command(type: string, input: z.ZodTypeAny) {
  return z.object({ type: z.literal(type), input }).strict();
}

const sharedCommands = [
  command("taxonomy.ensure", taxonomyCreate),
  command("taxonomy.create", taxonomyCreate),
  command("taxonomy.update", taxonomyUpdate),
  command("series.create", seriesCreate),
  command("series.update", seriesUpdate),
  command("story.update", storyUpdate),
  command("chapter.updateContent", chapterUpdate),
  command("chapter.reorder", chapterReorder),
] as const;

export const singleCommandSchema = z.discriminatedUnion("type", [
  ...sharedCommands,
  command("story.create", storyCreate(stableRef)),
  command("story.setRelationships", storyRelationships(stableRef)),
  command("chapter.createDraft", chapterCreate(stableRef)),
]);

export const packageCommandSchema = z.discriminatedUnion("type", [
  ...sharedCommands,
  command("story.create", storyCreate(packageRef)),
  command("story.setRelationships", storyRelationships(packageRef)),
  command("chapter.createDraft", chapterCreate(packageRef)),
]);

export const commandEnvelopeSchema = z.object({
  schemaVersion: z.literal(AGENT_WRITE_SCHEMA_VERSION),
  label: requiredText(AGENT_WRITE_LIMITS.maxLabelBytes),
  idempotencyKey: z.string().uuid(),
  command: singleCommandSchema,
}).strict();

const operation = z.object({
  operationId: z.string().max(AGENT_WRITE_LIMITS.maxOperationIdBytes)
    .regex(/^[a-z][a-z0-9_-]*$/),
  clientRef: z.string().max(AGENT_WRITE_LIMITS.maxClientRefBytes)
    .regex(/^[a-z][a-z0-9_-]*$/).optional(),
  dependsOn: z.array(z.string()).max(AGENT_WRITE_LIMITS.maxDependenciesPerOperation).optional(),
  command: packageCommandSchema,
}).strict();

function contentPackage(mode: z.ZodType<"execute" | "stage">) {
  return z.object({
    schemaVersion: z.literal(AGENT_WRITE_SCHEMA_VERSION),
    label: requiredText(AGENT_WRITE_LIMITS.maxLabelBytes),
    idempotencyKey: z.string().uuid(),
    mode,
    operations: z.array(operation).min(1).max(AGENT_WRITE_LIMITS.maxOperations),
  }).strict();
}

export const validatePackageSchema = contentPackage(z.enum(["execute", "stage"]));
export const executePackageSchema = contentPackage(z.literal("execute"));
export const stagePackageSchema = contentPackage(z.literal("stage"));
