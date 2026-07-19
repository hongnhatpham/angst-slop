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
authorization boundary.

### Active content

The story, chapter, series, tag, and publishing data currently used by the
public archive and private workspace. Published active content may be visible
to readers immediately.

### Content change set

A staged, reviewable proposal containing one or more content operations. A
change set records its expected source revisions, validation results, before
and after states, actor, and lifecycle status. Creating or validating a change
set does not modify active content.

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
includes its metadata and tag relationships. Every active-content mutation
that changes an aggregate increments its revision exactly once.

### Rollback

A new, staged and audited content change set that proposes restoring the exact
pre-apply state of an applied content change set. It follows normal validation
and apply rules, and does not erase the original change or its audit history.
