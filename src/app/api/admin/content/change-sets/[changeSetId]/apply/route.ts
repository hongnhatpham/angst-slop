import { adminJson, AdminApiError, adminRouteError, authorizeAdminApi, readAdminJson } from "@/lib/admin-api";
import { contentChangeSetRefs } from "@/lib/content-change-set-api";

type RouteContext = { params: Promise<{ changeSetId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const guard = await authorizeAdminApi(request, { write: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readAdminJson(request);
    if (
      !body
      || typeof body !== "object"
      || Array.isArray(body)
      || Object.keys(body).length !== 1
      || (body as { confirm?: unknown }).confirm !== true
    ) {
      throw new AdminApiError("APPLY_CONFIRMATION_REQUIRED", 422);
    }
    const { changeSetId } = await context.params;
    return adminJson(await guard.convex.mutation(contentChangeSetRefs.apply, { changeSetId }));
  } catch (error) {
    return adminRouteError(error);
  }
}
