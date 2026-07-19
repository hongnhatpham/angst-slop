import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  commandEnvelopeSchema,
  executePackageSchema,
  stagePackageSchema,
  validatePackageSchema,
} from "./agent-mcp-schemas";
import { parseAgentReadRequest, type AgentReadRequest } from "./agent-read";
import {
  parseAgentCommandEnvelope,
  parseAgentContentPackage,
  type AgentCommandEnvelope,
  type AgentContentPackage,
} from "./agent-write";

export const AGENT_MCP_PATH = "/api/agent/v1/mcp";

export type AgentMcpBackend = {
  contract: () => unknown;
  read: (request: AgentReadRequest) => Promise<unknown>;
  executeCommand: (request: AgentCommandEnvelope) => Promise<unknown>;
  validatePackage: (request: AgentContentPackage) => Promise<unknown>;
  executePackage: (request: AgentContentPackage) => Promise<unknown>;
  stagePackage: (request: AgentContentPackage) => Promise<unknown>;
  latestAgentTask: () => Promise<unknown>;
  revertLatestAgentTask: () => Promise<unknown>;
};

export function createAgentMcpServer(backend: AgentMcpBackend) {
  const server = new McpServer(
    { name: "haunted-letterbox-content", version: "1.0.0" },
    {
      instructions: [
        "Use content_contract before the first write to inspect the exact command and package schemas.",
        "Read stable IDs and revisions before updating existing records.",
        "Use content_package_validate before a multi-record execute or stage operation.",
        "Publishing, scheduling, media, comments, social accounts, and arbitrary database access are unavailable.",
      ].join(" "),
    },
  );

  server.registerResource(
    "agent-content-contract",
    "haunted-letterbox://agent/v1/contract",
    {
      title: "Haunted Letterbox Agent Content Contract",
      description: "Exact capabilities, commands, limits, identity rules, and stable errors.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [{
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(backend.contract()),
      }],
    }),
  );

  server.registerTool(
    "content_contract",
    {
      title: "Get content contract",
      description: "Return the exact v1 content capabilities, command names, limits, and connection URLs. Call before the first write.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => toolSuccess(backend.contract()),
  );

  server.registerTool(
    "content_read",
    {
      title: "Read editorial content",
      description: "List/search taxonomy, series, stories, or chapters, or fetch one by stable ID. Chapter detail includes reversible Markdown prose.",
      inputSchema: z.object({
        resource: z.enum(["taxonomy", "series", "stories", "chapters"]),
        id: z.string().min(1).optional(),
        search: z.string().min(1).max(80).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        cursor: z.number().int().min(0).max(500).optional(),
        kind: z.enum(["genre", "trope", "warning"]).optional(),
        status: z.string().min(1).optional(),
        seriesId: z.string().min(1).optional(),
        storyId: z.string().min(1).optional(),
        tagId: z.string().min(1).optional(),
      }).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (input) => runTool(async () => {
      const request = parseAgentReadRequest(input);
      return backend.read(request);
    }),
  );

  server.registerTool(
    "content_command",
    {
      title: "Execute one editorial command",
      description: "Execute one exact, bounded routine content command. Supply the canonical v1 envelope from content_contract, including a UUID idempotency key.",
      inputSchema: z.object({ request: commandEnvelopeSchema }).strict(),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ request }) => runTool(async () =>
      backend.executeCommand(parseAgentCommandEnvelope(request))),
  );

  server.registerTool(
    "content_package_validate",
    {
      title: "Validate an editorial package",
      description: "Preflight an exact v1 multi-record package without changing active content.",
      inputSchema: z.object({ request: validatePackageSchema }).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ request }) => runTool(async () =>
      backend.validatePackage(parseAgentContentPackage(request))),
  );

  server.registerTool(
    "content_package_execute",
    {
      title: "Execute an editorial package",
      description: "Atomically execute an exact v1 package whose mode is execute. No publishing or scheduling fields are accepted.",
      inputSchema: z.object({ request: executePackageSchema }).strict(),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ request }) => runTool(async () => {
      const contentPackage = parseAgentContentPackage(request);
      if (contentPackage.mode !== "execute") {
        throw new Error("INVALID_MODE: package execute requires mode execute.");
      }
      return backend.executePackage(contentPackage);
    }),
  );

  server.registerTool(
    "content_package_stage",
    {
      title: "Stage an editorial package",
      description: "Validate and stage an exact v1 package for CMS review without changing active content. Package mode must be stage.",
      inputSchema: z.object({ request: stagePackageSchema }).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ request }) => runTool(async () => {
      const contentPackage = parseAgentContentPackage(request);
      if (contentPackage.mode !== "stage") {
        throw new Error("INVALID_MODE: package stage requires mode stage.");
      }
      return backend.stagePackage(contentPackage);
    }),
  );

  server.registerTool(
    "latest_agent_task",
    {
      title: "Inspect latest AI task",
      description: "Return the newest AI content task and whether it can be reverted. Older tasks never become eligible after the newest task is reverted.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => runTool(() => backend.latestAgentTask()),
  );

  server.registerTool(
    "revert_latest_agent_task",
    {
      title: "Revert latest AI task",
      description: "Atomically restore the content state from immediately before the newest AI task. Fails entirely if any affected content has changed or is unsafe to remove; it never falls back to an older task.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async () => runTool(() => backend.revertLatestAgentTask()),
  );

  return server;
}

async function runTool(operation: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return toolSuccess(await operation());
  } catch (error) {
    const code = stableErrorCode(error);
    return {
      content: [{ type: "text", text: JSON.stringify({ error: { code } }) }],
      isError: true,
    };
  }
}

function toolSuccess(result: unknown): CallToolResult {
  const wrapped = { result } as Record<string, unknown>;
  return {
    content: [{ type: "text", text: JSON.stringify(wrapped) }],
    structuredContent: wrapped,
  };
}

function stableErrorCode(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const matches = [...message.matchAll(/\b([A-Z][A-Z0-9_]{2,}):/g)];
  return matches.at(-1)?.[1] ?? "INTERNAL_ERROR";
}
