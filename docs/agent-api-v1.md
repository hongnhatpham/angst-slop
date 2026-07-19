# Agent API v1: Phase 3 reads

The canonical discovery documents are:

- `GET /api/agent/v1/contract` for concise capabilities, authentication, limits,
  stable errors, identity rules, and server URLs.
- `GET /api/agent/v1/openapi.json` for OpenAPI 3.1.1 with embedded JSON Schema
  2020-12 components.

Discovery returns a runtime-specific OpenAPI document. The site document lists
only Clerk-cookie editorial reads. The Convex document lists bearer editorial
reads plus unauthenticated device authorization. This avoids implying that a
cookie works on the Convex origin or that a bearer secret works on the site
origin.

Both are unauthenticated discovery endpoints but still return
`Cache-Control: private, no-store`. Private reads always use the same header.

## Servers and authentication

The site server uses the existing signed-in Clerk author cookie and current
author allowlist. Its base URL is `<site-origin>/api/agent/v1`.

The delegated server is the Convex HTTP-action origin, normally derived from
`NEXT_PUBLIC_CONVEX_URL` by replacing `.convex.cloud` with `.convex.site`. Set
`NEXT_PUBLIC_CONVEX_SITE_URL` when an explicit HTTP-action origin is required.
Its base URL is `<convex-http-origin>/api/agent/v1` and reads require
`Authorization: Bearer <approved-device-secret>`.

The raw bearer value is parsed only by the Convex HTTP action, immediately
HMAC-digested, and never becomes a public Convex function argument. The internal
read transaction rechecks session status, expiry, revocation, current author
allowlisting, the author record, and `content:read` before projecting content.
An expired activated session is an authentication failure (`401`); an expired
pending device authorization request is no longer actionable (`410`).
Device success schemas describe the exact emitted secret/code/expiry payload
and the `pending` versus `approved` polling discriminant. Each documented device
error status also constrains `error.code` to only the codes that runtime maps to
that status; polling returns `AUTHOR_REQUIRED` with `403` if the approving
author is no longer allowed.

## Read routes

- `GET /taxonomy` and `GET /taxonomy/{id}`
- `GET /series` and `GET /series/{id}`
- `GET /stories` and `GET /stories/{id}`
- `GET /chapters` and `GET /chapters/{id}`

Lists accept only the resource-specific filters described by OpenAPI, plus
bounded `search`, `limit`, and numeric `cursor`. Chapter detail includes bounded
Markdown prose. The Markdown bound is measured in UTF-8 bytes; chapter lists
intentionally omit prose. Records expose stable
Convex IDs, aggregate revisions, status, and editorial relationships. Mutable
slugs are labels, not write identity.

Cookie reads may also return the existing author-boundary errors
`HOST_MISMATCH` (`400`), `CROSS_SITE_REQUEST` (`403`), `NOT_FOUND` (`403` from
the token author lookup), `CONVEX_TOKEN_UNAVAILABLE` (`503`), and the documented
authentication/configuration errors. The contract endpoint is the complete
machine-readable stable error registry.

This phase exposes no content writes, commands, packages, publishing, MCP,
media, comments, social accounts, or arbitrary table/query access.
