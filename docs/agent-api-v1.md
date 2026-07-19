# Agent API v1: reads and routine writes

The canonical discovery documents are:

- `GET /api/agent/v1/contract` for concise capabilities, authentication, limits,
  stable errors, identity rules, and server URLs.
- `GET /api/agent/v1/openapi.json` for OpenAPI 3.1.1 with embedded JSON Schema
  2020-12 request, success, and error components.

Discovery is runtime-specific. The site document uses the signed-in Clerk author
cookie. The Convex HTTP-action document uses delegated bearer authentication
and additionally exposes device authorization. Both advertise the same reads,
routine commands, package validation/execution, and optional staging. Neither implies
that a cookie works on the Convex origin or that a bearer works on the site
origin.

The site server exposes the hosted MCP endpoint at
`POST /api/agent/v1/mcp` using stateless
Streamable HTTP in JSON-response mode. Standard clients discover Clerk OAuth
2.1 through RFC 9728 protected-resource metadata and Clerk authorization-server
metadata; the endpoint also accepts the same approved delegated device bearer.
The site edge validates `Origin`, bounds the JSON body, verifies OAuth, and
forwards a short-lived HMAC assertion to Convex. Convex rechecks the current
author allowlist and effective `content:read`/`content:write` scope inside each
content transaction. The MCP adapter calls the same canonical read, command,
validation, execution, staging, and revert functions; it is not a second
content API.
Its discoverable `content_contract` tool/resource embeds the concise capability
contract plus the complete runtime-specific OpenAPI/JSON Schemas,
while `content_read`, `content_command`, and the three package tools provide the
bounded agent-facing operations. `latest_agent_task` and
`revert_latest_agent_task` expose the same deliberately narrow recovery path
described below. MCP does not add publishing permissions.

OAuth MCP requires Clerk dynamic client registration and the consent screen to
be enabled for the deployment. `AGENT_MCP_BRIDGE_SECRET` must contain the same
strong value in the site and Convex environments. Browser-origin MCP clients
must be explicitly listed in `AGENT_MCP_ALLOWED_ORIGINS`; requests without an
`Origin` header remain valid for desktop agents.
Clerk OAuth clients must also be explicitly listed by client ID in
`AGENT_MCP_ALLOWED_CLIENT_IDS`. OAuth proves the signed-in author identity; this
allowlist is the separate approval boundary for which agent applications may
receive routine `content:read` and `content:write` access. OAuth never grants
publishing access.

The concise contract includes `runtime` and one active `server` authentication
boundary. Its `servers` object is explicitly a cross-runtime connection
directory, not a claim that either credential works on both origins.

Discovery and all private API responses return
`Cache-Control: private, no-store, max-age=0`.

## Servers and authentication

The site server base is `<site-origin>/api/agent/v1`. Reads require the existing
signed-in Clerk author cookie and current author allowlist. Writes additionally
require the existing admin API write guard: matching host, same-origin browser
context, exact `Origin`, and `application/json`. This is the cookie route's CSRF
boundary.

The delegated server base is `<convex-http-origin>/api/agent/v1`. Set
`NEXT_PUBLIC_CONVEX_SITE_URL` when it cannot be derived from
`NEXT_PUBLIC_CONVEX_URL`. Private requests use
`Authorization: Bearer <approved-device-secret>`.

The raw bearer is parsed only in the Convex HTTP action and immediately
HMAC-digested. Only the digest enters the internal mutation. Every delegated
write transaction rechecks session status, expiry, revocation, the current
author allowlist, and `content:write`; this is not trusted solely to the HTTP
edge. The discovery contract exposes only the currently usable
`content:read` and `content:write` scopes.

## Read routes

- `GET /taxonomy` and `GET /taxonomy/{id}`
- `GET /series` and `GET /series/{id}`
- `GET /stories` and `GET /stories/{id}`
- `GET /chapters` and `GET /chapters/{id}`

Lists accept only their documented filters plus bounded `search`, `limit`, and
numeric `cursor`. Chapter detail includes bounded canonical Markdown prose.
Records expose stable IDs, aggregate revisions, status, and editorial
relationships. Mutable slugs are labels, never write identity.

## Routine write routes

- `POST /commands` executes one command envelope.
- `POST /packages/validate` preflights one executable package without applying
  content changes.
- `POST /packages/execute` atomically executes one executable package.
- `POST /packages/stage` validates and stores one package for CMS review without
  changing active content.

The command allowlist is exactly:

- `taxonomy.ensure`, `taxonomy.create`, `taxonomy.update`
- `series.create`, `series.update`
- `story.create`, `story.update`, `story.setRelationships`
- `chapter.createDraft`, `chapter.updateContent`, `chapter.reorder`

Requests are JSON-only and bounded to 250,000 streamed UTF-8 bytes, with an
early declared `Content-Length` check. Both command and package envelopes use
schema version 1, a non-empty label, and a UUID idempotency key. Packages
explicitly choose `mode: "execute"` or `mode: "stage"`, contain at most 25
operations, and are validated for unique
operation/client-reference names, typed references, dependencies, cycles,
duplicate aggregate targets, relationship bounds, exact IDs, expected
revisions, and canonical Markdown before the runtime writes. The validate route
accepts either mode; execute requires `mode: "execute"`, and stage requires
`mode: "stage"`.

Creates remain draft-safe. Routine commands cannot accept visibility,
publication, scheduling, media, or arbitrary database fields. Existing-record
mutations require a stable ID and current revision. Package client references
connect newly ensured/created taxonomy, series, stories, and draft chapters;
they are never fuzzy write identity.

Successful command and package execution returns `agentTaskId`, `replayed`,
and the typed operation result. A repeated idempotency key with the same request
returns the recorded result; reuse for a different request returns
`IDEMPOTENCY_CONFLICT` (`409`). Package validation returns exact `valid`,
`mode`, `operationCount`, and `operationIds` fields.

Staging writes only a validated `agent-package` change set. It creates no active
content and no completed agent task. The existing CMS validation and apply flow
rechecks the full package; apply executes it atomically and records the completed
agent task and recovery state. Before apply, stage retries with the same request
return the same change set. After apply, the completed task owns the key and a
new stage attempt returns `IDEMPOTENCY_CONFLICT`; the key is also reserved
against direct execution while staged.

Each OpenAPI response status constrains `error.code` to the stable codes that
the selected runtime maps to that status. Important groups are malformed JSON
(`400`), authentication (`401`), author/scope/origin rejection (`403`), missing
stable records (`404`), revision/slug/idempotency conflicts (`409`), byte or
transaction limits (`413`), non-JSON bodies (`415`), contract validation
(`422`), and unavailable configuration (`503`). Raw backend messages are not
returned.

## Revert the latest AI task

- `GET /agent-tasks/latest` returns only the newest completed or reverted AI
  content task and its `canRevert` state.
- `POST /agent-tasks/latest/revert` accepts the exact empty JSON object `{}` and
  reverts only that newest task.

The revert checks every affected aggregate still has the revision produced by
the task before making any write. Updated records, relationships, and chapter
prose are restored atomically; records created by the task are removed only
when they are still unchanged drafts, unpublished and unscheduled, and have no
references outside the same task. Any drift or unsafe removal returns
`REVERT_CONFLICT` and writes nothing. A successful revert marks that task
reverted; it does not expose an older task as the next undo target. This is a
single safety valve, not a general content-history interface.

Publishing or scheduling, media, comments, social
accounts, and arbitrary table/query access are not exposed by this phase.
