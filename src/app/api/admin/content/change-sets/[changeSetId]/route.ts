import { adminJson, adminRouteError, authorizeAdminApi } from "@/lib/admin-api";
import { contentChangeSetRefs } from "@/lib/content-change-set-api";

type RouteContext = { params: Promise<{ changeSetId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const guard = await authorizeAdminApi(request);
  if (!guard.ok) return guard.response;
  try {
    const { changeSetId } = await context.params;
    return adminJson(await guard.convex.query(contentChangeSetRefs.get, { changeSetId }));
  } catch (error) {
    return adminRouteError(error);
  }
}
