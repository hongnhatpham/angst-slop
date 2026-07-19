import { describe, expect, it } from "vitest";
import { adminRouteError, readAdminJson, validateAdminApiRequest } from "./admin-api";

const url = "https://example.test/api/admin/content/change-sets";

describe("admin API request boundary", () => {
  it("accepts same-origin JSON writes", () => {
    const request = new Request(url, {
      method: "POST",
      headers: {
        host: "example.test",
        origin: "https://example.test",
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
      },
      body: "{}",
    });
    expect(validateAdminApiRequest(request, true)).toBeNull();
  });

  it("rejects cross-site, wrong-origin, and non-JSON writes", async () => {
    const crossSite = validateAdminApiRequest(new Request(url, {
      headers: { "sec-fetch-site": "cross-site" },
    }), false);
    expect(crossSite?.status).toBe(403);

    const wrongOrigin = validateAdminApiRequest(new Request(url, {
      method: "POST",
      headers: { origin: "https://attacker.test", "content-type": "application/json" },
      body: "{}",
    }), true);
    expect(wrongOrigin?.status).toBe(403);

    const formPost = validateAdminApiRequest(new Request(url, {
      method: "POST",
      headers: { origin: "https://example.test", "content-type": "text/plain" },
      body: "{}",
    }), true);
    expect(formPost?.status).toBe(415);
  });

  it("streams JSON through a byte limit before parsing", async () => {
    await expect(readAdminJson(new Request(url, { method: "POST", body: '{"long":true}' }), 5))
      .rejects.toMatchObject({ code: "REQUEST_TOO_LARGE", status: 413 });
    await expect(readAdminJson(new Request(url, { method: "POST", body: "{" })))
      .rejects.toMatchObject({ code: "INVALID_JSON", status: 400 });
  });

  it("extracts stable codes from wrapped Convex errors", async () => {
    const response = adminRouteError(new Error(
      "[CONVEX M(contentChangeSets:apply)] Server Error Uncaught Error: REVISION_CONFLICT: stale target",
    ));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: { code: "REVISION_CONFLICT" } });

    const malformed = adminRouteError(new Error(
      "ArgumentValidationError: Object is missing the required field changeSetId",
    ));
    expect(malformed.status).toBe(422);
    await expect(malformed.json()).resolves.toEqual({ error: { code: "INVALID_CHANGE_SET_ID" } });
  });
});
