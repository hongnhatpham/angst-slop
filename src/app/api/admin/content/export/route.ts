import { AdminApiError, adminRouteError, adminJson, authorizeAdminApi } from "@/lib/admin-api";
import { contentChangeSetRefs } from "@/lib/content-change-set-api";

export async function GET(request: Request) {
  const guard = await authorizeAdminApi(request);
  if (!guard.ok) return guard.response;
  try {
    const search = new URL(request.url).searchParams;
    const allowed = new Set(["storyId", "storySlug", "chapterId", "chapter"]);
    if ([...search.keys()].some((key) => !allowed.has(key))) {
      throw new AdminApiError("INVALID_EXPORT_SELECTOR", 422);
    }
    const stories = search.getAll("storyId");
    const storySlugs = search.getAll("storySlug");
    const chapters = search.getAll("chapterId");
    const chapterPaths = search.getAll("chapter");
    const result = await guard.convex.query(contentChangeSetRefs.exportContent, {
      ...(stories.length ? { storyIds: stories } : {}),
      ...(storySlugs.length ? { storySlugs } : {}),
      ...(chapters.length ? { chapterIds: chapters } : {}),
      ...(chapterPaths.length ? { chapterPaths } : {}),
    });
    return adminJson(result);
  } catch (error) {
    return adminRouteError(error);
  }
}
