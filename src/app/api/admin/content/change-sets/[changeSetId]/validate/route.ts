import { adminJson, adminRouteError, authorizeAdminApi, readAdminJson } from "@/lib/admin-api";
import { contentChangeSetRefs } from "@/lib/content-change-set-api";

type RouteContext = { params: Promise<{ changeSetId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const guard = await authorizeAdminApi(request, { write: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readAdminJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0) {
      throw new Error("INVALID_ENVELOPE: validate body must be an empty JSON object.");
    }
    const { changeSetId } = await context.params;
    return adminJson(await guard.convex.mutation(contentChangeSetRefs.validate, { changeSetId }));
  } catch (error) {
    return adminRouteError(error);
  }
}
