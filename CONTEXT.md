# Domain Context

## Purpose

This product is a public fiction archive with a private, single-author content
workspace. Public readers remain account-free. Content management is available
only through an authenticated author boundary.

## Terms

### Author

The person authorized to manage production content. The author signs in through
Clerk and must match the configured author allowlist. "Admin" and "end admin"
refer to this same domain role; they do not imply a separate multi-user admin
model.

### Author agent

Software acting on the author's instructions through an author-authorized
production session. An author agent is not an independent author, does not own
a long-lived production credential, and must not bypass the author's normal
authorization boundary. The author agent is a first-class consumer of the
author workspace alongside the human-facing CMS.

### Author workspace

The private content-management product used by both the author and the author
agent. It exposes a human CMS interface and a machine-readable agent interface
over the same domain commands, validation rules, authorization boundary, and
audit history. Neither interface writes directly to arbitrary database tables.

### Agent interface

The machine-facing part of the author workspace. Its canonical contract is a
versioned HTTP API described by OpenAPI and JSON Schema. A hosted MCP endpoint
exposes the same reads and commands as agent tools and contains no independent
business logic. Browser-session agents, delegated agent sessions, HTTP clients,
MCP agents, and the human CMS all converge on the same command layer.

Cookie-authenticated calls to the agent interface receive routine content
read/write authority only. The human CMS retains its existing author actions,
while headless agent publishing requires a delegated agent session with the
separate `publish` scope.

The initial agent interface covers the editorial domain: taxonomy, series,
stories, story relationships, chapters, prose, chapter ordering, and separately
scoped publishing or scheduling. Cover and media uploads, comment moderation,
and social-account administration remain human-workspace capabilities.

### Agent session

A short-lived, revocable capability that the signed-in author grants to an
author agent. An agent session carries explicit command scopes and expiry, can
be used by an agent that does not control the author's browser, and is recorded
as the actor for every command. It is not a raw Clerk session, Convex token,
deployment key, or permanent API key. Browser-session agents may use the same
agent interface without minting a separate capability for routine content work.

A headless agent obtains an agent session through device authorization. It
keeps a high-entropy device secret and presents a separate short human code;
the author approves that code in the author workspace after reviewing the
requested scopes and expiry. Approval activates the device secret as the
short-lived capability, making polling retry-safe without copying credentials
through a conversation. The author can inspect and revoke active sessions.

The default content-management scope can read active content and run routine
content commands. Publishing and scheduling require a separately granted
`publish` scope. A publish-scoped agent may execute an explicit, revision-checked
visibility transition without an additional human click; the author already
authorized that ability when approving the scoped session. Republish and
reschedule remain distinct transitions. Hard deletion is not an initial agent
capability.

### Routine content command

An authorized, audited request to create or update taxonomy, series, stories,
chapters, relationships, ordering, metadata, or prose. New chapters are drafts;
updating already-published chapter content preserves its publication state and
timestamps. A routine content command may commit immediately when valid. It
cannot publish, schedule, unpublish, hide, archive, or delete public content as
an incidental side effect.

### Content package

A bounded, idempotent group of routine content commands that may create and
connect taxonomy, series, a story, and draft chapters in one request. Package
operations use client reference names so later operations can refer to records
created earlier in the same package. The server validates the complete
dependency graph before one atomic commit; either every operation succeeds or
none changes active content. Packages that exceed transaction limits are split
into dependency-aware packages by the client.

Content identity is exact. Updates target a stable record ID and current
aggregate revision. Taxonomy may be reused with an `ensure` command keyed by
tag kind plus normalized slug while preserving the existing global slug
namespace: an exact same-kind match is reused, an absent slug is created, and a
slug owned by another kind returns `TAXONOMY_KIND_CONFLICT`. An existing record
is never silently edited. Explicit creates fail on duplicates. Search may
suggest candidates, but fuzzy names never select a write target.

### Agent task

One author-instructed unit of work performed through an agent session. An agent
task may contain one routine command or one atomic content package. The system
records the affected records and the minimum pre-task state needed to offer a
single `Revert latest AI task` action in the author workspace.

### Visibility transition

An explicit command that changes whether or when content is publicly visible,
including publishing, scheduling, republishing, unpublishing, hiding, or
archiving. Visibility transitions are distinct from routine content commands
and use dedicated validation, revision checks, scope checks, and audit
semantics.

### Active content

The story, chapter, series, tag, and publishing data currently used by the
public archive and private workspace. Published active content may be visible
to readers immediately.

### Content change set

A staged, reviewable proposal containing one or more content operations. A
change set records its expected source revisions, validation results, before
and after states, actor, and lifecycle status. Change sets are an optional
batch-safety workflow for large or risky edits rather than the only agent write
path. Creating or validating a change set does not modify active content.
The same content package contract can be staged as a change set when the author
or agent wants a preview before execution.

### Apply

The explicit transition that writes a validated content change set to active
content. Applying content changes is distinct from publishing or scheduling a
chapter. Because the author and author agent share an authorized session, a
normal apply confirmation is a workflow safeguard, not proof that a human
person performed the action. The author may explicitly instruct her agent to
perform this confirmation and apply the validated change set.

### Aggregate revision

An opaque or integer version for one logical content aggregate. A chapter
aggregate includes its chapter metadata and prose blocks; a story aggregate
includes its metadata and tag relationships. Series and taxonomy records also
carry revisions. Every human, agent, publishing, scheduling, or revert mutation
that changes an aggregate increments its revision exactly once.

### Revert latest AI task

A simple recovery action that restores content affected by the chronologically
newest completed agent task to its pre-task state. Once that task is reverted,
no older task becomes eligible, so this cannot peel back history as an undo
stack. The revert is atomic and refuses to overwrite records changed after that
agent task. Records created by the task may be deleted only inside this special
revert when they are unchanged, unpublished, unscheduled, and unreferenced
outside the task; otherwise the revert returns `REVERT_CONFLICT`.
