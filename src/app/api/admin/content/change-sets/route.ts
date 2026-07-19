import {
  adminJson,
  adminRouteError,
  authorizeAdminApi,
  readAdminJson,
} from "@/lib/admin-api";
import { contentChangeSetRefs } from "@/lib/content-change-set-api";

export async function GET(request: Request) {
  const guard = await authorizeAdminApi(request);
  if (!guard.ok) return guard.response;
  try {
    return adminJson(await guard.convex.query(contentChangeSetRefs.list, {}));
  } catch (error) {
    return adminRouteError(error);
  }
}

export async function POST(request: Request) {
  const guard = await authorizeAdminApi(request, { write: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readAdminJson(request);
    return adminJson(
      await guard.convex.mutation(contentChangeSetRefs.create, { request: body }),
      201,
    );
  } catch (error) {
    return adminRouteError(error);
  }
}
