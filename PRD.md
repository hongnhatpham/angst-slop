# PRD: sorecandy Fiction Archive and CMS

## Problem Statement

The project needs a custom fiction website for hosting original angst stories with a built-in author CMS. The current product direction is not a generic blog or fandom archive clone. It should feel moody, quiet, and emotionally restrained while staying easy to read for long chapters.

The site is for a single author and public readers. Readers should not need accounts. The author needs a secure dashboard to write, organize, tag, schedule, and publish stories. The implementation should target Vercel hosting and use Convex as the backend rather than Supabase, Neon, or Vercel Postgres.

## Solution

Build a Vercel-hosted Next.js application backed by Convex. The public site presents series, stories, chapters, tags, story status filters, and anonymous story/chapter comments. The authenticated CMS lets the single author manage series, stories, covers, tags, content warnings, chapters, drafts, scheduled publishing, chapter ordering, and comment moderation.

The reader experience should keep sane defaults instead of exposing too many controls. It should feel lovely and effortless to read: readable serif prose, calm spacing, sticky progress, clear chapter navigation, quiet anonymous comments, and a grey-indigo-dark-purple-silver-black palette. Cover art is optional. When missing, the site should render a dark purple shape placeholder.

## User Stories

1. As a public reader, I want to browse latest story updates, so that I can quickly find newly published chapters.
2. As a public reader, I want to browse featured stories, so that I can start with the author's recommended work.
3. As a public reader, I want to filter stories by tag, so that I can find specific genres, tropes, or content warnings.
4. As a public reader, I want to filter by ongoing stories, so that I can follow active serials.
5. As a public reader, I want to filter by completed stories, so that I can choose finished work.
6. As a public reader, I want to open a series page, so that I can see all stories belonging to a larger continuity.
7. As a public reader, I want to open a story hub, so that I can review synopsis, status, tags, warnings, and chapters before reading.
8. As a public reader, I want clear content warning tags, so that I can make informed reading choices.
9. As a public reader, I want optional cover art to appear consistently, so that story pages feel polished without requiring every story to have custom art.
10. As a public reader, I want a dark purple placeholder when cover art is missing, so that missing images do not make the site feel broken.
11. As a public reader, I want a distraction-free chapter page, so that I can focus on the prose.
12. As a public reader, I want readable serif chapter text, so that long chapters feel closer to a printed reading experience.
13. As a public reader, I want a sticky reading progress indicator, so that I can understand how far I am through a chapter.
14. As a public reader, I want simple previous and next chapter navigation, so that I can move through a story without returning to the hub.
15. As a public reader, I want a chapter selector, so that I can jump to another chapter when needed.
16. As a public reader, I want the reader to have a good default font size, line length, line height, and background, so that I do not need to configure anything before reading.
17. As a public reader, I want the visual tone to be melancholic and atmospheric, so that the site matches the emotional register of the stories.
18. As a public reader, I want the design to avoid excessive edginess, so that the site feels mature rather than theatrical.
19. As a public reader, I want public pages to load quickly on mobile, so that reading is comfortable away from desktop.
20. As a public reader, I want public pages to be indexable, so that stories can be discovered through search engines.
21. As the author, I want to sign into a private CMS, so that only I can manage content.
22. As the author, I want to create and edit series, so that related stories can be grouped together.
23. As the author, I want to create and edit story metadata, so that titles, slugs, synopses, status, tags, and warnings stay accurate.
24. As the author, I want to mark stories as ongoing or completed, so that readers can filter based on reading preference.
25. As the author, I want to upload optional cover art, so that stories can use graphics exported from tools like Canva.
26. As the author, I want the CMS to preserve a cover placeholder when art is absent, so that publishing is not blocked by artwork.
27. As the author, I want a rich text chapter editor, so that I can draft or paste chapters comfortably.
28. As the author, I want bold and italic formatting, so that prose emphasis is preserved.
29. As the author, I want blockquotes, so that quoted or stylized passages can be represented.
30. As the author, I want scene-break dividers, so that chapter pacing can be formatted correctly.
31. As the author, I want chapter drafts, so that unfinished writing is never public accidentally.
32. As the author, I want published chapters, so that readers see approved work.
33. As the author, I want scheduled publishing, so that chapters can go live at planned times.
34. As the author, I want drag-and-drop chapter ordering, so that chapter lists are easy to rearrange.
35. As the author, I want keyboard-accessible chapter ordering, so that reordering is not mouse-only.
36. As the author, I want tag management for genres, tropes, and warnings, so that story metadata stays consistent.
37. As the author, I want a controlled warning catalog with optional author notes, so that warnings are clear without becoming decorative.
38. As a public reader, I want to comment on a story without logging in, so that I can respond to the work freely.
39. As the author, I want no ratings, so that stories are not reduced to category labels or intensity scores.
40. As the author, I want public reading without reader accounts, so that access stays simple.
41. As a public reader, I want to comment on an individual chapter without logging in, so that discussion can stay attached to the exact chapter.
42. As a public reader, I want comment threads to show only exact timestamps, so that comments stay anonymous and uncluttered.
43. As the author, I want comments to publish instantly, so that readers do not wait for approval before seeing their response.
44. As the author, I want a comments queue in `/admin`, so that I can review, edit, hide, show, and delete comments from one place.
45. As the author, I want `Reviewed` to mark a comment as checked without changing public visibility, so that moderation triage stays separate from public display.
46. As the author, I want public comments to reject links and obvious spam, so that anonymous comments stay manageable.
47. As the author, I want the CMS to use Convex live data, so that dashboard state updates cleanly after edits.
48. As the author, I want deployment to Vercel, so that publishing the site is straightforward.
49. As the author, I want my signed-in browser agent to export selected live stories and chapters, so that large edits do not require repository access.
50. As the author, I want agent edits staged as a validated before/after change set, so that nothing changes live while I review it.
51. As the author, I want one explicit atomic apply action for a conflict-free change set, so that a stale or partial batch cannot overwrite newer work.
52. As the author, I want agent text edits separated from publishing and visibility transitions, so that a large edit cannot silently publish, schedule, hide, or reorder content.

## Implementation Decisions

- Use Next.js App Router with TypeScript for the public site and CMS routes.
- Deploy the web app on Vercel.
- Use Convex for database, server functions, file storage, search, and scheduled publishing.
- Use Clerk for author authentication unless Convex Auth becomes the explicit project choice later.
- Use TipTap for the chapter rich text editor in the CMS.
- Use dnd-kit sortable for chapter ordering in the CMS.
- Model the product around one author. There is no multi-author collaboration in v1.
- Keep public reading account-free. There are no reader profiles, bookmarks, or reading history in v1.
- Exclude ratings entirely from v1.
- Support instant anonymous comments on published stories and published chapters. Comments do not have display names; public comment cards show exact timestamps to the second.
- Keep story comments and chapter comments in separate threads.
- Reject comment submissions that contain links, including URL prefixes, `www.`, markdown links, bare domains, and email-style link text.
- Store public comments as plain text only. Do not render submitted HTML or auto-link URLs.
- Add moderation state for unreviewed/reviewed, visible/hidden, edited, and soft-deleted comments.
- In admin, the action label is `Reviewed`, not `Review`; it clears a comment from the needs-review queue without changing public visibility.
- Admin `Edit` changes comment text for moderation cleanup and records `editedAt`.
- Support series containing multiple stories.
- Support stories containing ordered chapters.
- Store chapter metadata separately from chapter content blocks. This avoids oversized Convex documents and keeps rendering/search practical.
- Store story tags as genres, tropes, and warnings.
- Support story status values for draft, ongoing, completed, and hidden or archived internal states as needed.
- Support chapter status values for draft, scheduled, and published.
- Use Convex scheduled functions for scheduled chapter publishing.
- Use Convex file storage for cover art.
- Render a dark purple shape placeholder when a story has no cover art.
- Discovery pages include tag browsing, ongoing stories, completed stories, featured stories, and latest updates.
- Search in v1 should prioritize title, synopsis, tags, series, and status. Full chapter body search can come later.
- Public readers can access only published stories and published chapters.
- The CMS is accessible only to the authenticated author.
- The reading page should use stable defaults rather than a large settings panel. Good defaults include readable serif prose, restrained line length, comfortable line height, dark background, and simple chapter controls.
- The visual palette should be grey, indigo, dark purple, silver, and black. Avoid neon goth, generic SaaS gradients, and excessive decorative effects.
- Give the signed-in author and her browser agent a private same-origin JSON API backed by the existing Clerk session and author allowlist; do not expose long-lived agent keys or raw Clerk/Convex tokens.
- Limit the first agent contract to updates of existing story title/slug/subtitle/synopsis and chapter title/slug/summary/Markdown prose.
- Require stable target IDs, expected aggregate revisions, strict field allowlists, bounded exports/requests, validation, and one atomic apply mutation.
- Keep publishing, scheduling, visibility, relationships, creation, deletion, reordering, chunking, and rollback proposals outside the first release.

### Core Modules

- Content model: Convex schema for users, series, stories, chapters, chapter blocks, tags, scheduled publishes, and cover assets.
- Public discovery: homepage, tag pages, ongoing/completed filters, series pages, and story hubs.
- Reader renderer: chapter page, progress indicator, chapter navigation, prose rendering, and cover placeholder behavior.
- CMS shell: authenticated author dashboard and navigation.
- Story manager: series/story metadata editing, cover upload, status, tags, warnings, and synopsis.
- Chapter editor: TipTap editor, block serialization, draft save, publish, and scheduled publish.
- Chapter ordering: dnd-kit sortable list and Convex mutation for position updates.
- Publishing scheduler: Convex scheduled function workflow for making scheduled chapters public.
- Anonymous comments: Convex-backed public story and chapter comment submission, visible comment queries, timestamps to seconds, and no-name display.
- Comment moderation: `/admin/comments` queue with filters for needs review, visible, hidden, and deleted comments, plus `Reviewed`, `Edit`, `Hide`, `Show`, and soft-delete actions.
- Verification layer: unit tests for content transformations and Playwright checks for reader/CMS flows.
- Agent change sets: authenticated contract/export API, aggregate revisions, staged operations, conflict validation, structured diffs, reader-style preview, and explicit atomic apply.

## Testing Decisions

- Tests should cover observable behavior, not implementation details.
- Content model tests should verify that draft, scheduled, and published content is separated correctly.
- Chapter serialization tests should verify that TipTap editor content maps cleanly into renderable chapter blocks.
- Chapter ordering tests should verify that reordered chapter IDs produce correct positions.
- Scheduled publishing tests should verify that scheduled chapters become published at the expected time and remain hidden before then.
- Reader rendering tests should verify published chapter access, previous/next navigation, series/story links, and sane typography defaults.
- Discovery tests should verify tags, ongoing stories, completed stories, featured stories, and latest updates.
- CMS tests should verify that unauthenticated users cannot access author routes.
- Agent API tests should verify signed-out/non-author rejection, same-origin JSON enforcement, strict proposal parsing, reversible Markdown, idempotency, conflicts, bounded exports, and protected publication fields.
- Agent change-set browser checks should cover list, import, validation, diff/preview, confirmation, conflict, and applied result states at desktop and mobile widths.
- Cover tests should verify uploaded covers and placeholder rendering.
- Comment tests should verify instant public display, separate story/chapter threads, exact timestamp formatting, link rejection, duplicate/rate guard behavior, and admin moderation actions.
- Run Playwright browser checks for the homepage, story hub, reading page, and CMS dashboard once the app can run locally.

## Out of Scope

- Reader accounts.
- Story ratings or intensity ratings.
- Reader profiles, avatars, display names, threaded replies, likes, reactions, and comment subscriptions.
- Multi-author collaboration.
- Public submissions.
- Payments, subscriptions, or gated stories.
- Social sharing mechanics beyond normal URLs and metadata.
- Advanced personalization.
- Full chapter-body search in v1.
- DOCX import in v1.
- Native mobile apps.

## Further Notes

- TipTap is only for authoring. The public reader should render clean prose, not load editor state or editor UI.
- dnd-kit is only for CMS chapter ordering. Public chapter navigation should remain simple links and selectors.
- Convex is the backend of record. The project should not add Supabase, Vercel Postgres, Neon, or Vercel Blob unless a future decision replaces Convex.
- The PRD intentionally keeps the reader settings minimal because the requested direction is a sane, lovely default rather than a configurable reading app.
