import type { SerializedChapterBlock } from "./chapter-serialization";

export type CmsSeriesStatus = "draft" | "published" | "hidden" | "archived";
export type CmsStoryStatus = "draft" | "ongoing" | "completed" | "hidden" | "archived";
export type CmsChapterStatus = "draft" | "scheduled" | "published" | "hidden" | "archived";
export type CmsTagKind = "genre" | "trope" | "warning";
export type CmsCommentStatus = "visible" | "hidden" | "deleted";
export type CmsCommentTargetType = "series" | "story" | "chapter";

export type CmsSocialAccount = {
  id: string;
  platform: string;
  label: string;
  url: string;
  handle: string;
  visible: boolean;
  sortOrder: number;
  updatedAt: string;
};

export type CmsSeries = {
  id: string;
  revision: number;
  title: string;
  slug: string;
  summary: string;
  status: CmsSeriesStatus;
  storyCount: number;
  updatedAt: string;
};

export type CmsTag = {
  id: string;
  revision: number;
  kind: CmsTagKind;
  name: string;
  label: string;
  slug: string;
  description: string;
  authorNote: string;
  storyCount: number;
  updatedAt: string;
};

export type CmsChapter = {
  id: string;
  storyId: string;
  storySlug: string;
  storyTitle: string;
  title: string;
  slug: string;
  summary: string;
  status: CmsChapterStatus;
  sortOrder: number;
  position: number;
  wordCount?: number;
  scheduledFor?: string;
  publishedAt?: string;
  updatedAt: string;
  blocks: SerializedChapterBlock[];
};

export type CmsStory = {
  id: string;
  title: string;
  slug: string;
  subtitle: string;
  synopsis: string;
  status: CmsStoryStatus;
  seriesId?: string;
  seriesSlug?: string;
  seriesTitle?: string;
  featured: boolean;
  coverAssetId?: string;
  coverUrl?: string;
  tagSlugs: string[];
  warningSlugs: string[];
  counts: {
    draft: number;
    scheduled: number;
    published: number;
    hidden: number;
  };
  chapters: CmsChapter[];
  updatedAt: string;
};

export type CmsComment = {
  id: string;
  targetType: CmsCommentTargetType;
  seriesId?: string;
  seriesSlug?: string;
  seriesTitle?: string;
  storyId?: string;
  storySlug?: string;
  storyTitle?: string;
  chapterId?: string;
  chapterSlug?: string;
  chapterTitle?: string;
  body: string;
  status: CmsCommentStatus;
  reviewed: boolean;
  createdAt: string;
  updatedAt: string;
  editedAt?: string;
  hiddenAt?: string;
  deletedAt?: string;
};

export type CmsDashboard = {
  author: {
    clerkUserId: string;
    email?: string;
    name?: string;
  };
  stories: CmsStory[];
  series: CmsSeries[];
  tags: CmsTag[];
  socialAccounts: CmsSocialAccount[];
  comments: CmsComment[];
  drafts: CmsChapter[];
  scheduled: CmsChapter[];
  chapters: CmsChapter[];
  totals: {
    stories: number;
    series: number;
    tags: number;
    drafts: number;
    scheduled: number;
    publishedChapters: number;
    unreviewedComments: number;
  };
};
