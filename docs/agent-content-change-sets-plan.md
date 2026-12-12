# Production Agent Content Change Sets (Superseded)

This update-only plan has been superseded by
[`agent-capable-cms-plan.md`](./agent-capable-cms-plan.md). The implemented
change-set prototype remains useful as the optional staging and preview path,
but it is not the complete agent-capable CMS.

Status: Superseded; retained as the update-only prototype record
Owner: Product author  
Last updated: 2026-07-19

## Outcome

Enable the signed-in author and her browser-capable agent to make large,
structured edits against the live production website without repository or
source-file access.

The agent reads current production content, submits a batch proposal, and uses
the private workspace to validate and preview it. No active content changes
until an explicit apply step. Publishing and scheduling remain separate,
explicit transitions.

## Product constraints

- Convex remains the backend of record.
- Clerk and the configured author allowlist remain the authorization boundary.
- The author agent acts through an author-authorized production session. It is
  not a second author account or an independent production principal.
- Public readers remain account-free.
- Draft and scheduled chapters must not leak publicly.
- An ordinary content edit must not silently publish, republish, reschedule, or
  unpublish a chapter.
- Existing published chapter transition guards remain authoritative.
- The feature must be usable from the deployed website without Git, local
  scripts, or source checkout access.

## Non-goals

- Multi-author collaboration.
- General public content APIs.
- Long-lived agent API keys in the first release.
- Source-controlled content as the production authority.
- Arbitrary HTML, JavaScript, or unsupported rich-text nodes.
- Hard deletion through the agent workflow.
- Autonomous publication without a distinct, reviewable publishing action.

## Primary workflow

1. The author signs in to the production workspace through Clerk.
2. The author agent reads the authenticated agent contract and exports the
   requested production content.
3. The agent submits a content change set with stable target keys, expected
   revisions, and proposed changes.
4. The server normalizes and validates the proposal without modifying active
   content.
5. The workspace displays validation results, conflicts, structured diffs, and
   a reader-style preview.
6. The author or author-directed agent explicitly confirms and applies the
   change set.
7. The server applies recoverable operations, records before and after states,
   and reports the exact result of every operation.
8. A later release may create an audited restoration proposal from the recorded
   pre-apply state.

## Production interface

### Workspace routes

- `/admin/change-sets`: list staged, applied, failed, and rolled-back change
  sets.
- `/admin/change-sets/new`: import or paste an agent proposal.
- `/admin/change-sets/[changeSetId]`: validation, diff, preview, confirmation,
  and application detail.

The existing compact CMS design remains the visual baseline. The new screens
should prioritize scan-friendly worklists, errors, diffs, and explicit actions
instead of decorative dashboard widgets.

### Authenticated API routes

- `GET /api/admin/agent-contract`
  - Returns the current OpenAPI document or equivalent JSON schema.
  - Documents supported operations, content shapes, error codes, limits, and
    publishing restrictions.
- `GET /api/admin/content/export`
  - Exports selected series, stories, chapters, and tags from production.
  - Supports narrow selection by stable ID or slug.
  - Returns Markdown prose, structured metadata, stable IDs, and revision
    values.
- `POST /api/admin/content/change-sets`
  - Creates a staged change set.
  - Requires a client-generated idempotency key.
- `GET /api/admin/content/change-sets/[changeSetId]`
  - Returns status, validation, conflicts, diffs, and application results.
- `POST /api/admin/content/change-sets/[changeSetId]/validate`
  - Revalidates against current active content without modifying it.
- `POST /api/admin/content/change-sets/[changeSetId]/apply`
  - Explicitly confirms and applies a validated, conflict-free change set.

All routes are private, no-store, and protected by the existing Clerk session
and author allowlist. Browser agents use same-origin requests from the signed-in
workspace. Each route uses one shared server guard that performs the Clerk
session check, configured-author allowlist check, exact `401`/`403` handling,
Origin/Host and Fetch Metadata validation, CSRF validation for cookie-authenticated
writes, JSON content-type enforcement, no-store headers, and request-size checks
before full payload parsing. The route invokes Convex server-side with the
author session token. Raw Clerk or Convex tokens must never appear in change-set
payloads, logs, UI, or documentation.

## Content contract

Use a versioned JSON envelope with Markdown chapter bodies:

```json
{
  "schemaVersion": 1,
  "idempotencyKey": "client-generated-uuid",
  "label": "Revise chapter summaries and opening prose",
  "operations": [
    {
      "operationId": "op-1",
      "operation": "update",
      "target": {
        "type": "chapter",
        "id": "existing-convex-chapter-id",
        "storySlug": "salt-in-the-walls",
        "chapterSlug": "the-letter"
      },
      "expectedRevision": 12,
      "patch": {
        "title": "The Unopened Letter",
        "bodyMarkdown": "First paragraph...\n\n---\n\nSecond scene..."
      }
    }
  ]
}
```

Supported first-release operations:

- Update existing story text metadata without changing relationships,
  visibility, or publication fields.
- Update existing chapter title, slug, summary, and prose without changing its
  story, order, visibility, publication status, or timestamps.

Updates target the stable Convex ID and aggregate revision returned by export.
Slugs are informational labels and routing previews, not record identity.
The first release rejects multiple operations against the same aggregate in one
change set.

Deferred operations:

- Creating series, stories, chapters, tags, or warnings.
- Cross-operation references to newly created records.
- Relationship and tag changes.
- Chapter reorder.
- Hide, archive, delete, publish, schedule, republish, or unpublish.
- Batches too large to fit one supported Convex mutation.

Unsupported operations return stable machine-readable error codes. Unknown
fields are rejected rather than ignored.

### Markdown mapping

- Paragraphs map to paragraph blocks.
- `>` maps to blockquote blocks.
- `---` maps to scene breaks.
- `**bold**` and `*italic*` map to supported marks.
- Raw HTML and unsupported nodes are rejected.
- The server normalizes Markdown and returns the normalized representation in
  the preview response so the agent and author can see exactly what will be
  stored.

## Change-set model

Add dedicated Convex records rather than placing uncommitted revisions in the
active content tables.

### Content change set

- Author and agent-provided label.
- Lifecycle status: `draft`, `validated`, `applied`, or `superseded`.
- Schema version and request checksum.
- Idempotency key.
- Created, validated, and applied timestamps.
- Author identity for every state transition.
- Summary counts and validation state.
- Optional future source change-set ID for restoration proposals.

### Change-set operation

- Operation order and type.
- Stable target ID plus human-readable slugs where available.
- Expected aggregate revision.
- Proposed patch or create payload.
- Before-state captured during final validation.
- Normalized after-state.
- Field-level validation and conflict results.
- Apply status and stable failure code.

Large prose bodies use separate operation records so change-set summary
documents remain bounded. The initial release enforces a total operation and
payload limit known to fit one apply mutation.

## Validation and conflicts

Validation must check:

- Required titles, slugs, synopses, and non-empty chapter prose.
- Supported slug format and uniqueness.
- Series, story, tag, warning, and chapter references.
- Tag kind correctness.
- Supported Markdown and normalized block limits.
- Publishing-state restrictions.
- Request and per-operation size limits.
- Current active aggregate revision against `expectedRevision`.
- References and public URLs affected by slug changes.
- Duplicate operations targeting the same aggregate.
- Attempts to patch protected fields such as `status`, `storyId`, `sortOrder`,
  `scheduledFor`, `publishedAt`, `latestPublishedAt`, tags, or warnings.

Any revision mismatch blocks the affected operation. The initial release should
block the whole apply action until every operation is conflict-free; it should
not silently skip conflicts.

Add an integer or opaque revision to each editable logical aggregate. A chapter
revision covers both its metadata row and prose blocks. A story revision covers
its metadata and, when relationship editing is introduced, its tag rows. Every
mutation touching an aggregate increments that revision exactly once.

## Apply and publication semantics

- Creating, editing, validating, previewing, or approving a change set does not
  modify active content.
- Apply writes content changes only after final server-side validation.
- Apply never infers a publish or scheduling transition from content metadata.
- Creating chapters through this workflow defaults to draft.
- Changes to an already published chapter become live only through explicit
  apply confirmation for that staged revision; its publication timestamp and
  status remain unchanged.
- Publishing a draft, scheduling a draft, or intentionally republishing remains
  a separate operation with dedicated confirmation copy and server guards.
- Visibility, archive, deletion, and publishing fields are rejected by the
  first-release patch schema.

The server cannot distinguish a human click from an agent action when both use
the same Clerk author session. A normal confirmation is therefore a workflow
safeguard only. The agreed product behavior is that the author may explicitly
instruct her agent to confirm and apply a validated change set. Step-up
authentication is not required for ordinary content application. Publishing,
scheduling, and other visibility transitions remain separate protected
operations outside the first release.

## Atomicity and recovery

- The first release accepts only a batch known to fit one Convex mutation.
- One mutation requires `validated`, re-reads and checks every aggregate
  revision, captures before-state, applies every operation, increments
  revisions, records after-state, and marks the change set `applied`.
- If validation or any write fails, the mutation commits none of the active
  content or per-operation result changes.
- Retrying an already applied idempotency key returns the existing result.
- Chunking, execution leases, partial application, and resume are deferred until
  a real content volume requires them.
- A future rollback action creates a new staged restoration change set. It does
  not apply immediately. It records defined inverse operations and requires the
  current revision to equal the exact committed after-revision before following
  the normal validation and apply workflow.
- A future inverse of create archives or hides the created record rather than
  hard-deleting it.

## Security

- Reuse the same server-side Clerk author verification as current `/api/admin`
  routes.
- Require same-origin requests for session-cookie writes and JSON content types.
- Use the shared server guard for CSRF and same-origin enforcement rather than
  relying on Clerk middleware route matching alone.
- Return `401` for signed-out requests and `403` for signed-in non-authors.
- Apply request, operation-count, and content-size limits.
- Rate-limit creation and application separately.
- Never accept arbitrary Convex table names, query expressions, code, or HTML.
- Store audit metadata but never session tokens or secrets.
- Use no-store responses for private content exports and change-set data.
- Keep production application disabled until the change-set schema and server
  functions have been deployed and verified.

Long-lived delegated credentials are deferred. If a future agent cannot use a
signed-in browser, add short-lived, scoped capabilities minted by the author
from the workspace. Do not reuse deployment keys or expose raw Clerk/Convex
tokens as an agent credential.

## Delivery plan

### Phase 1: revisions, shared auth guard, contract, and read-only export

- Add aggregate revisions and increment them through every existing write path.
- Add and test the shared `/api/admin` server guard.
- Define versioned content and error schemas.
- Add authenticated agent-contract and scoped story/chapter export endpoints.
- Add tests for signed-out, non-author, and configured-author access.
- Verify exports cannot expose drafts outside the authenticated boundary.

### Phase 2: staging and validation

- Add change-set and operation tables for update-only operations.
- Implement idempotent creation, normalization, validation, and conflict checks.
- Add `/admin/change-sets` list and detail views.
- Verify create, validate, and preview paths do not touch active content.

### Phase 3: diff and preview

- Add field-level metadata diffs and prose diffs.
- Render proposed chapters with the public reader renderer.
- Display slug/URL changes and publishing-state warnings.
- Add accessible error, status, and confirmation announcements.

### Phase 4: bounded atomic apply

- Add final transaction-local validation and explicit apply confirmation.
- Add one-mutation atomic application, results, and audit history.
- Preserve all existing publication transition rules.
- Verify concurrency conflicts prevent stale overwrites.

### Phase 5: evaluate expansion

- Verify a realistic update-only, multi-chapter change set in production.
- Use measured payload sizes and author workflow feedback to decide whether to
  add creates, relationships, reorder, visibility transitions, or chunking.

### Phase 6: staged restoration proposals

- Define inverses from exact committed before/after revisions.
- Create restoration change sets without applying them automatically.
- Add restoration preview, conflict detection, and audit UI.
- Verify restoration cannot overwrite unrelated newer edits.

### Phase 7: visibility and publishing operations

- Design dedicated hide/archive/publish/schedule operations only after the
  editing workflow is stable.
- Require explicit transition contracts and preserve published-chapter policy.

### Phase 8: optional delegated access

- Evaluate short-lived, scoped agent capabilities only if browser-session API
  access proves insufficient.
- Treat this as a separate security decision and architecture review.

## Verification gates

Before production enablement:

- Unit tests cover schema parsing, Markdown normalization, validation, conflict
  detection, idempotency, and operation ordering.
- Integration tests prove no write occurs during export, staging, validation,
  or preview.
- Auth tests prove signed-out and non-author requests cannot read or mutate
  private content.
- Tests prove stale aggregate revisions block application.
- Tests prove ordinary apply cannot publish, schedule, unpublish, or republish.
- Failure-injection tests prove a failed apply commits no active content or
  operation-result writes.
- Playwright covers the signed-in change-set list, diff, preview, confirmation,
  conflict, and apply result.
- A development or preview deployment completes a realistic multi-chapter edit
  before production is enabled.
- Production begins with read-only export and staging enabled; apply is enabled
  only after live authenticated verification.

## Documentation and release

- Update `PRODUCT.md` with the author-agent workflow once product decisions are
  confirmed.
- Update `PRD.md` with user stories, implementation decisions, and explicit
  non-goals.
- Add API contract examples and stable error-code documentation.
- Update `DEPLOYMENT.md` with the staged production-enable procedure.
- Record user-visible behavior in `CHANGELOG.md`.
- Do not publish or deploy implementation until this plan is reviewed and the
  unresolved product decisions below are confirmed.

## Confirmed product decisions

- The signed-in author may explicitly instruct her agent to apply a validated
  content change set. Ordinary content application does not require step-up
  authentication.
- Apply cannot change publishing, scheduling, or visibility state in the first
  release.
- Delivery proceeds through a preview deployment and signed-in acceptance test
  before merging to `main` and verifying production.

## Independent review record

The 2026-07-19 review checked the proposal against the current Clerk route,
Convex schema and mutations, product constraints, and published-content rules.
The plan was revised to address these findings:

- Shared-session agents cannot be distinguished from human clicks; the product
  deliberately permits author-directed agent application.
- Clerk middleware matching is not sufficient route authorization or CSRF
  protection; every route needs a shared author guard.
- `updatedAt` is not a safe revision for chapter metadata plus blocks.
- Stable IDs must be authoritative; mutable slugs cannot identify updates.
- Final conflict checks and writes must occur in the same transaction.
- Visibility transitions conflict with the ordinary-edit publishing invariant.
- Rollback must create a staged restoration proposal, not apply immediately.
- The initial scope was too broad for a safe production slice.
