import { handleAuthorAgentWrite } from "@/lib/agent-write-api";

export async function POST(request: Request) {
  return handleAuthorAgentWrite(request, "package-stage");
}
