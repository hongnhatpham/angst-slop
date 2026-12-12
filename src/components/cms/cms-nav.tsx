"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  IconChangeSet,
  IconChapters,
  IconConnect,
  IconDashboard,
  IconDrafts,
  IconQuote,
  IconScheduled,
  IconSeries,
  IconStories,
  IconTags,
} from "./cms-icons";

type NavItem = {
  href: string;
  label: string;
  icon: (props: { className?: string }) => React.ReactNode;
  /** Live count badge for triage queues. */
  countKey?: "drafts" | "scheduled" | "comments";
  /** Match nested routes (e.g. /admin/stories/...) as active. */
  exact?: boolean;
};

type NavGroup = { label: string; items: NavItem[] };

const groups: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { href: "/admin", label: "Dashboard", icon: IconDashboard, exact: true },
    ],
  },
  {
    label: "Library",
    items: [
      { href: "/admin/series", label: "Series", icon: IconSeries },
      { href: "/admin/stories", label: "Stories", icon: IconStories },
      { href: "/admin/chapters", label: "Chapters", icon: IconChapters },
      { href: "/admin/tags", label: "Tags", icon: IconTags },
      { href: "/admin/social", label: "Social", icon: IconConnect },
      {
        href: "/admin/comments",
        label: "Comments",
        icon: IconQuote,
        countKey: "comments",
      },
    ],
  },
  {
    label: "Publishing",
    items: [
      {
        href: "/admin/drafts",
        label: "Drafts",
        icon: IconDrafts,
        countKey: "drafts",
      },
      {
        href: "/admin/scheduled",
        label: "Scheduled",
        icon: IconScheduled,
        countKey: "scheduled",
      },
    ],
  },
  {
    label: "Staging",
    items: [
      { href: "/admin/change-sets", label: "Change sets", icon: IconChangeSet },
    ],
  },
];

export type NavCounts = { drafts: number; scheduled: number; comments: number };

export function CmsNav({ counts }: { counts: NavCounts }) {
  const pathname = usePathname();

  return (
    <nav className="cms-nav" aria-label="Author workspace">
      {groups.map((group) => (
        <div key={group.label} role="group" aria-label={group.label}>
          <p className="cms-nav-group">{group.label}</p>
          {group.items.map((item) => {
            const active = item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
            const count = item.countKey ? counts[item.countKey] : 0;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`cms-nav-link${active ? " is-active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <Icon />
                <span className="cms-nav-label">{item.label}</span>
                {item.countKey && count > 0 ? (
                  <span className="cms-nav-count" aria-label={`${count} ${item.label.toLowerCase()}`}>
                    {count}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
