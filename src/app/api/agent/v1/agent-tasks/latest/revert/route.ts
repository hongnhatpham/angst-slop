import { handleRevertLatestAgentTaskForAuthor } from "@/lib/agent-revert-api";

export async function POST(request: Request) {
  return handleRevertLatestAgentTaskForAuthor(request);
}
