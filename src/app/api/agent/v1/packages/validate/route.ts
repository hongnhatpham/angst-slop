import { handleAuthorAgentWrite } from "@/lib/agent-write-api";

export function POST(request: Request) {
  return handleAuthorAgentWrite(request, "package-validate");
}
