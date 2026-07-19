import { auth, currentUser } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { NextResponse } from "next/server";
import { isAllowedCmsAuthor } from "./cms-auth";
import { issueCmsConvexToken } from "./cms-convex-token";
import { getCmsSetupStatus } from "./cms-env";

export const ADMIN_API_MAX_BODY_BYTES = 250_000;
const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie, Authorization",
};

type GuardResult =
  | { ok: true; convex: ConvexHttpClient }
  | { ok: false; response: NextResponse };

export async function authorizeAdminApi(
  request: Request,
  options: { write?: boolean } = {},
): Promise<GuardResult> {
  const requestError = validateAdminApiRequest(request, options.write ?? false);
  if (requestError) return { ok: false, response: requestError };

  const setup = getCmsSetupStatus();
  if (!setup.ready) return { ok: false, response: adminError("CMS_NOT_CONFIGURED", 503) };
  const session = await auth();
  if (!session.userId) return { ok: false, response: adminError("AUTH_REQUIRED", 401) };

  let email: string | undefined;
  if (!setup.authorIds.includes(session.userId) && setup.authorEmails.length > 0) {
    email = (await currentUser())?.primaryEmailAddress?.emailAddress;
  }
  if (!isAllowedCmsAuthor({ userId: session.userId, email }, setup)) {
    return { ok: false, response: adminError("AUTHOR_REQUIRED", 403) };
  }

  const tokenResult = await issueCmsConvexToken({
    userId: session.userId,
    email,
    getToken: session.getToken,
    setup,
  });
  if (tokenResult.status !== 200) {
    const status = tokenResult.status === 404 ? 403 : tokenResult.status;
    return { ok: false, response: adminError(tokenResult.error, status) };
  }

  const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  convex.setAuth(tokenResult.token);
  return { ok: true, convex };
}

export async function readAdminJson(request: Request, maxBytes = ADMIN_API_MAX_BODY_BYTES) {
  const reader = request.body?.getReader();
  if (!reader) throw new AdminApiError("INVALID_JSON", 400);
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw new AdminApiError("REQUEST_TOO_LARGE", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new AdminApiError("INVALID_JSON", 400);
  }
}

export function adminJson(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: PRIVATE_HEADERS });
}

export function adminError(code: string, status: number, message?: string) {
  return adminJson({ error: { code, ...(message ? { message } : {}) } }, status);
}

export function adminRouteError(error: unknown) {
  if (error instanceof AdminApiError) return adminError(error.code, error.status);
  const message = error instanceof Error ? error.message : "INTERNAL_ERROR";
  const code = extractStableErrorCode(message)
    ?? (message.includes("changeSetId") || message.includes("Value does not match validator")
      ? "INVALID_CHANGE_SET_ID"
      : "INTERNAL_ERROR");
  const status = statusForCode(code);
  return adminError(code, status);
}

export class AdminApiError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}

export function validateAdminApiRequest(request: Request, write: boolean) {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  if (host && host.toLowerCase() !== url.host.toLowerCase()) {
    return adminError("HOST_MISMATCH", 400);
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") {
    return adminError("CROSS_SITE_REQUEST", 403);
  }
  if (!write) return null;
  if (request.headers.get("origin") !== url.origin) {
    return adminError("ORIGIN_REQUIRED", 403);
  }
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    return adminError("JSON_REQUIRED", 415);
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > ADMIN_API_MAX_BODY_BYTES) {
    return adminError("REQUEST_TOO_LARGE", 413);
  }
  return null;
}

function statusForCode(code: string) {
  if (code === "AUTH_REQUIRED") return 401;
  if (code === "AUTHOR_REQUIRED") return 403;
  if (code.includes("NOT_FOUND")) return 404;
  if (
    code.includes("CONFLICT")
    || code === "CHANGE_SET_NOT_VALIDATED"
    || code === "CHANGE_SET_SUPERSEDED"
  ) return 409;
  if (code === "RATE_LIMITED") return 429;
  if (code.includes("LIMIT") || code === "REQUEST_TOO_LARGE") return 413;
  if (
    code.startsWith("INVALID_")
    || code.endsWith("_REQUIRED")
    || code === "PROTECTED_FIELD"
    || code === "UNKNOWN_FIELD"
    || code === "UNSUPPORTED_MARKDOWN"
    || code === "UNSUPPORTED_SCHEMA_VERSION"
    || code === "DUPLICATE_TARGET"
  ) return 422;
  return 500;
}

function extractStableErrorCode(message: string) {
  const matches = [...message.matchAll(/\b([A-Z][A-Z0-9_]{2,}):/g)];
  return matches.at(-1)?.[1];
}
