import {
  handleSiteAgentMcp,
  handleSiteAgentMcpOptions,
} from "@/lib/agent-mcp-proxy";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleSiteAgentMcp(request);
}

export async function OPTIONS(request: Request) {
  return handleSiteAgentMcpOptions(request);
}

export async function GET(request: Request) {
  return handleSiteAgentMcp(request);
}

export async function DELETE(request: Request) {
  return handleSiteAgentMcp(request);
}
