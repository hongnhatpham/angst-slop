import { handleLatestAgentTaskForAuthor } from "@/lib/agent-revert-api";

export async function GET(request: Request) {
  return handleLatestAgentTaskForAuthor(request);
}
