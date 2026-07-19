import { makeFunctionReference } from "convex/server";
import type { FunctionReference } from "convex/server";

export type ContentExportArgs = {
  storyIds?: string[];
  storySlugs?: string[];
  chapterIds?: string[];
  chapterPaths?: string[];
};

export const contentChangeSetRefs = {
  exportContent: makeFunctionReference<"query", ContentExportArgs, unknown>(
    "contentChangeSets:exportContent",
  ),
  create: makeFunctionReference<"mutation", { request: unknown }, unknown>(
    "contentChangeSets:create",
  ),
  list: makeFunctionReference<"query", Record<string, never>, unknown>(
    "contentChangeSets:list",
  ),
  get: makeFunctionReference<"query", { changeSetId: string }, unknown>(
    "contentChangeSets:get",
  ),
  validate: makeFunctionReference<"mutation", { changeSetId: string }, unknown>(
    "contentChangeSets:validate",
  ),
  apply: makeFunctionReference<"mutation", { changeSetId: string }, unknown>(
    "contentChangeSets:apply",
  ),
} satisfies Record<string, FunctionReference<"query" | "mutation">>;
