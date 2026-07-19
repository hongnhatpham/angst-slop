import { handleAuthorAgentRead } from "@/lib/agent-read-api";

export function GET(request: Request) {
  return handleAuthorAgentRead(request, "chapters");
}
