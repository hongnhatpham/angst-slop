# Agent-Capable Author Workspace

Status: Independently reviewed; ready for implementation
Owner: Product author
Last updated: 2026-07-19

## Outcome

Keep the existing private CMS for the author while adding a first-class agent
interface that lets the author's AI agent manage the live website without
repository, source-file, database-console, Clerk-token, or Convex-token access.

The human CMS and agent interface are two clients of one author workspace. They
must use the same domain commands, validation, authorization, transaction rules,
and publication safeguards.

## Confirmed product decisions

- The human CMS remains available and continues to support normal author work.
- The agent interface is a peer, not browser automation layered over form fields.
- Routine editorial commands may write immediately when valid and authorized.
- A change set is optional for large or risky work; it is not required for every
  agent edit.
- Headless agents connect through a short-lived, revocable agent session.
- Agent sessions are approved through a device authorization flow in the CMS.
- REST with OpenAPI and JSON Schema is the canonical machine contract.
- A hosted MCP endpoint exposes the same command layer as agent tools.
- Default agent scope can read and manage editorial content.
- Publishing and scheduling require a separately granted `publish` scope.
- A publish-scoped agent may perform an explicit transition without another
  human click.
- A bounded content package may atomically create taxonomy, a series or story,
  relationships, and draft chapters with client references.
- Updates require exact stable IDs and current revisions. Fuzzy matching never
  selects a write target.
- Taxonomy supports exact `ensure` by kind plus normalized slug.
- The CMS offers one `Revert latest AI task` recovery action rather than a
  general undo/history system.
- The initial agent surface excludes media uploads, comment moderation, social
  accounts, and general hard deletion.
- Cookie-authenticated agent-API calls receive content read/write scope only;
  delegated agent publishing requires a bearer session with `publish` scope.
- Only the chronologically newest completed AI task can be reverted; reverting
  it does not make an older task eligible.
- Production remains disabled until preview acceptance by the author.

## Domain scope

### Read and discovery

The agent can list, search, and fetch:

- genres, tropes, and warning tags;
- series and their stories;
- stories, relationships, tags, warnings, status, and revision;
- chapters, ordering, status, revision, and Markdown prose;
- the latest agent task and whether it can be reverted;
- supported commands, scopes, limits, and stable error codes.

Search is advisory. Write commands use exact IDs, exact taxonomy keys, or client
references within one content package.

### Routine content commands

The default content-management scope supports:

- `taxonomy.ensure`, `taxonomy.create`, and `taxonomy.update`;
- `series.create` and `series.update`;
- `story.create` and `story.update`;
- assigning a story to a series;
- assigning genres, tropes, and warnings to a story;
- `chapter.createDraft` and `chapter.updateContent`;
- updating prose through the supported Markdown mapping;
- `chapter.reorder` within one story;
- executing or staging a bounded content package.

Routine commands cannot incidentally publish, schedule, republish, unpublish,
hide, archive, or hard-delete content.

Creates default series, stories, and chapters to draft-safe states. Content
updates may edit an already-published chapter's metadata or prose, but preserve
its existing publication status and timestamps.

### Visibility commands

A session with the separate `publish` scope may explicitly:

- publish a draft series;
- publish a draft chapter now;
- schedule a draft chapter;
- cancel or replace a schedule through a dedicated command;
- rely on chapter publication's existing promotion of a draft story to ongoing.

Story completion, hide/archive, republish, and reschedule are explicitly
deferred until their dedicated transitions are designed. Routine series/story
create and update commands do not accept visibility status fields.

Every transition requires the target ID, current revision, intended transition,
and an idempotency key. Existing published-chapter guards remain authoritative.

### Out of initial scope

- cover or media upload and AI image generation;
- comment moderation;
- social-account management;
- arbitrary Convex queries or table access;
- fuzzy write matching;
- multi-author permissions;
- permanent agent API keys;
- general hard deletion;
- a general-purpose audit browser or arbitrary historical rollback.

## Shared command layer

Extract the existing CMS mutation behavior into author-domain commands. The
human CMS, REST routes, content-package executor, optional change-set workflow,
and MCP tools call these commands rather than maintaining separate mutations.

Reusable command handlers execute inside a caller-owned Convex mutation. A
single-command mutation invokes one handler. A content-package mutation resolves
the actor, validates the whole package, then invokes all handlers inside that
same transaction. A handler never starts its own transaction.

The trusted actor adapter derives identity and effective scopes server-side:

- Clerk identity and the author allowlist for the human CMS and browser API;
- the HTTP bearer adapter hashes the raw capability before command parsing, and
  the same Convex mutation performs the active delegated-session lookup from
  that digest;
- no command payload may select its actor, author ID, or scopes.

MCP uses the same bearer adapter and command mutations. Raw Clerk, Convex, or
agent credentials never become command fields.

Delegated writes enter through a Convex HTTP action or equivalent trusted server
boundary that hashes the raw capability and invokes a non-public internal Convex
mutation. No public Convex function accepts the digest. The internal mutation
rechecks session activity, expiry, revocation, and effective scopes inside the
same transaction that validates and executes the command or package.

The shared command layer owns:

- input parsing and normalization;
- trusted actor and scope enforcement;
- domain validation and stable errors;
- exact identity and revision checks;
- execution within the caller's Convex transaction boundary;
- idempotency;
- affected-record reporting;
- agent-task snapshot recording when invoked by an agent.

Existing CMS UI behavior must remain compatible while it migrates to the shared
commands. No route accepts arbitrary table names, fields, query expressions, or
code.

## Agent authentication

### Browser session

A browser-capable agent may call the agent interface through the author's normal
signed-in Clerk session and configured author allowlist for `content:read` and
`content:write`. Cookie authentication alone never grants the agent API's
`publish` scope. The human CMS retains its existing explicit author publishing
controls.

### Device authorization

1. A headless agent requests a high-entropy device secret, separate short human
   code, verification URL, and requested scopes.
2. The agent shows only the verification URL and short human code to the author.
3. The author signs in to the CMS and reviews the agent label, scopes, and expiry.
4. The author approves or denies the request.
5. The agent polls with the high-entropy device secret. After approval, that
   same secret identifies the activated short-lived session, making polling and
   handoff retry-safe without returning a second raw credential.
6. The author can view and revoke active sessions in the CMS.

Device secrets and human codes expire quickly. Human codes are single-use,
attempt-limited, and never sufficient to authenticate an agent. Request creation,
code attempts, and polling are separately rate-limited. Device secrets and
active capabilities are stored hashed, carry bounded expiry and explicit scopes,
and are never logged. Revocation takes effect on the next request.

Initial scopes:

- `content:read`;
- `content:write`;
- `publish` as an optional elevated scope.

## Canonical HTTP contract

Use a versioned `/api/agent/v1` boundary with private no-store responses.
Representative resources:

- `GET /contract` or `/openapi.json`;
- `POST /device/requests` and polling endpoint;
- signed-in CMS approval and revocation endpoints;
- `GET /taxonomy`, `/series`, `/stories`, and `/chapters`;
- `GET /stories/{id}` and `/chapters/{id}`;
- `POST /commands` for one routine or visibility command;
- `POST /packages/validate`;
- `POST /packages/execute`;
- `POST /packages/stage` for optional change-set review;
- `GET /agent-tasks/latest`;
- `POST /agent-tasks/latest/revert`.

The exact route layout may be consolidated, but the OpenAPI document and JSON
Schemas are versioned source of truth. Responses include stable IDs, revisions,
normalized values, affected records, agent-task ID, and machine-readable errors.

## Hosted MCP interface

Expose one Streamable HTTP MCP endpoint using bearer authorization, the stable
MCP authorization profile, Origin validation, and typed/discriminated tool
schemas. It authenticates with the same delegated agent session and maps tools
directly to the HTTP/domain contract. Do not expose a generic arbitrary-command
tool. The hosted endpoint provides:

- one `/mcp` endpoint supporting the required Streamable HTTP methods;
- OAuth protected-resource metadata and bearer challenges for client discovery;
- the same device approval as the user-facing authorization interaction.

Initial typed tools cover:

- contract and capability discovery;
- taxonomy search and ensure;
- series, story, and chapter reads;
- routine command execution;
- content-package validation, execution, and optional staging;
- publish or schedule only when the session has `publish` scope;
- latest-agent-task status and revert.

MCP contains no independent validation or database logic. REST and MCP results
must be semantically identical.

## Content packages

A content package is a bounded ordered graph of commands with:

- schema version;
- agent task label;
- idempotency key;
- client reference names;
- operations and dependencies;
- exact IDs and expected revisions for existing records;
- `execute` or `stage` mode selected explicitly.

Example dependency flow:

1. ensure `genre:gothic`;
2. ensure `warning:grief`;
3. create `story:letterbox` using those references;
4. create `chapter:opening` under that story;
5. create `chapter:return` under that story.

The server validates references, uniqueness, Markdown, relationships, scopes,
limits, and revisions before one atomic commit. A retry with the same
idempotency key returns the recorded result. Oversized packages return a stable
limit error so the agent can split work deliberately.

## Exact identity rules

- Updates use stable Convex IDs plus expected revisions.
- Explicit creates fail on exact slug/key conflicts.
- Add revisions to series and taxonomy and expose them through human CMS and
  agent reads. Every human, agent, scheduler, publishing, or revert write
  increments each changed aggregate exactly once.
- Preserve the current globally unique taxonomy slug namespace.
- `taxonomy.ensure` uses kind plus normalized slug and never edits a match. It
  returns `TAXONOMY_KIND_CONFLICT` when another kind owns that slug.
- Client references exist only within one package.
- Slugs remain mutable public routing labels, not record identity.
- Searches may suggest candidates but cannot authorize a write target.

## Revert latest AI task

Each successful agent task stores the minimum before-state and resulting
revisions needed for one recovery action.

One API command or one content package is one agent task. Agents should package
the commands belonging to one user instruction together when atomicity permits.

`Revert latest AI task`:

- targets only the chronologically newest completed agent task;
- becomes unavailable after that task is reverted; older tasks do not become
  eligible;
- checks that every affected record still has the task's resulting revision;
- atomically restores the pre-task content and relationships;
- physically deletes task-created records only inside this special revert and
  only when they are unchanged, unpublished, unscheduled, and unreferenced
  outside the task;
- refuses the whole revert if later human or agent edits would be overwritten;
- returns `REVERT_CONFLICT` for unsafe created-record removal or revision drift;
- records that the task was reverted and who requested it.

This is not a general historical undo system.

## Security and operational safeguards

- Reuse Clerk plus the configured author allowlist for browser authorization.
- Hash delegated capabilities at rest and never log or persist raw tokens.
- Require explicit scope checks inside the shared command layer.
- Use same-origin and CSRF protection for cookie-authenticated writes.
- Use bearer-token rules for delegated agent requests; never mix cookie and
  bearer assumptions silently.
- Resolve actor identity and effective scopes inside the same Convex mutation
  that validates and executes a write.
- Enforce JSON content types, request sizes, command counts, Markdown limits,
  rate limits, and idempotency.
- Return `401` for missing/invalid sessions and `403` for insufficient scope.
- Make all private reads no-store.
- Record the author, agent-session ID, agent-task ID, time, and affected records.
- Never expose Clerk tokens, Convex tokens, deploy keys, or direct database APIs.

Preview and production configuration:

- Set a strong Convex `AGENT_SESSION_DIGEST_PEPPER` of at least 32 characters.
- Set Convex `AGENT_VERIFICATION_URL` to the deployed `/admin/agent-access` page
  (or provide `NEXT_PUBLIC_SITE_URL` to the Convex deployment).
- Before public exposure, proxy the Convex HTTP-action routes through the site
  edge and apply per-route/per-IP rate limiting there in addition to the
  application-level global and trusted-source limits.

## Delivery sequence

### 1. Extract the in-scope shared commands

- Extract only taxonomy, series, story, relationship, chapter, ordering, and
  initial publication behavior from existing CMS mutations.
- Migrate the matching CMS screens incrementally; leave media, comments, and
  social administration untouched.
- Add optional revisions to series and taxonomy, expose revisions through CMS
  and agent reads, and increment every changed aggregate exactly once.
- Preserve global taxonomy slug uniqueness and add the explicit cross-kind
  conflict described above.
- Add idempotency and stable errors to the in-scope commands.

### 2. Agent sessions and CMS connection UI

- Add device requests, hashed agent sessions, scope approval, expiry, listing,
  and revocation.
- Add an `Agent access` page to the existing CMS.

### 3. Read API and canonical contract

- Add versioned OpenAPI/JSON Schema discovery.
- Add bounded taxonomy, series, story, and chapter reads/search.
- Verify browser-session and delegated-session authorization.

### 4. Routine commands and content packages

- Add exact create, ensure, update, relationship, prose, and reorder commands.
- Add atomic package validation and execution with client references.
- Extend the existing change-set implementation so the same package may be
  staged when requested.

### 5. Hosted MCP adapter

- Map MCP tools to the canonical contract.
- Verify HTTP and MCP parity for successes and stable errors.
- Verify the intended real agent completes MCP connection without copying a
  secret through chat.

### 6. Latest-task recovery

- Record minimal task snapshots and resulting revisions.
- Add the CMS `Revert latest AI task` action and agent endpoint.

### 7. Optional publishing scope

- Add explicit publish/schedule tools and preserve all current transition
  guards.
- Verify a normal content command cannot change visibility.

### 8. Preview acceptance and production gate

- Connect a real agent through device authorization.
- Have it create taxonomy, a story, relationships, and multiple draft chapters.
- Update that content from both the agent and human CMS.
- Test idempotent retry, revision conflict, revocation, optional staging,
  scoped publishing, and latest-task revert.
- Confirm public pages and existing CMS workflows remain correct.
- Merge and deploy production only after author acceptance.

## Acceptance scenarios

The revised design is complete when the preview proves:

1. A signed-in author approves a one-time agent connection.
2. The agent discovers its tools and limits without source access.
3. The agent atomically creates exact taxonomy, a story, relationships, and
   multiple draft chapters.
4. Repeating the request does not duplicate content.
5. Human CMS edits and agent commands use identical validation.
6. A stale revision is rejected without a partial write.
7. A cookie-authenticated agent API call cannot publish.
8. A delegated publish-scoped session can perform an explicit valid transition.
9. Revocation blocks the agent's next request.
10. `Revert latest AI task` restores only the chronologically newest task unless
    newer edits or external references make that unsafe; reverting it does not
    expose an older undo.
11. Media, comments, social settings, arbitrary database access, and hard
    deletion remain unavailable to the agent.

## Treatment of the existing prototype

The current update-only change-set API and UI are useful components, but they
are not the final agent interface. Keep them as a staging and preview path while
moving validation and execution onto the shared command layer. Do not publish
the prototype to production as though it satisfies the full outcome.
