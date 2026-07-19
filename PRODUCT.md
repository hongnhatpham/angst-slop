# Product

## Register

brand

## Users

Public readers browse melancholic light novels and fractured romance without accounts. They arrive to find new chapters, choose ongoing or completed stories, inspect tags and warnings, read long chapters on desktop or mobile, and leave plain anonymous comments on stories or chapters.

The single author uses a private CMS to create series, story metadata, covers, tags, warnings, chapters, drafts, scheduled releases, chapter order, and comment moderation.

The author may also direct a browser-capable agent through the signed-in production workspace. The agent can export selected live stories or chapters, stage a bounded update-only change set, validate revisions and slugs, and explicitly apply reviewed text edits. This path cannot create, reorder, publish, schedule, hide, archive, or delete content.

## Product Purpose

sorecandy is a custom melancholic light novel archive and authoring system. Public success means the archive is readable, indexable, calm, easy to browse, and open to lightweight reader response without accounts. Author success means publishing workflows stay controlled, drafts remain private, story organization remains clear, and comment moderation stays recoverable.

## Brand Personality

Moody. Restrained. Literary.

The interface should feel melancholic and quiet without theatrical goth styling. The reading experience should feel closer to a considered printed object than a generic blog feed.

## Anti-references

Avoid generic SaaS dashboards, neon goth styling, social fandom-archive clutter, ratings, ornate genre decoration, overbuilt reader settings, and marketing landing-page composition. Comments should feel quiet and local to the story or chapter, not like a social feed.

Do not use Supabase, Neon, Vercel Postgres, or Vercel Blob in v1. Convex is the backend of record.

## Design Principles

1. Reading is the core surface: prose width, line height, contrast, and navigation win over decoration.
2. Warnings are informational: visible, plain, and not ornamental.
3. Public routes expose only published content. Drafts and scheduled chapters must not leak into counts, links, metadata, or readers.
4. The archive should open directly into usable content, not a promotional hero.
5. CMS screens should be compact and practical, with no decorative widgets that do not support author workflow.
6. Anonymous comments publish instantly, but moderation must be easy to recover from: reviewed state, edit, hide/show, and soft delete.

## Accessibility & Inclusion

Target WCAG AA contrast for text and controls. Maintain account-free public reading. Support keyboard navigation for CMS ordering when implemented. Respect reduced-motion preferences for any animation.
