import { adminJson, authorizeAdminApi } from "@/lib/admin-api";
import { agentContract } from "@/lib/agent-contract";

export async function GET(request: Request) {
  const guard = await authorizeAdminApi(request);
  if (!guard.ok) return guard.response;
  return adminJson(agentContract);
}
