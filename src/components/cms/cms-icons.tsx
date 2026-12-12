/**
 * Compact 16px line icons for the CMS. One stroke weight, one visual language,
 * so the workspace reads as a single tool rather than a pile of widgets.
 */

type IconProps = {
  size?: number;
  className?: string;
};

function Svg({
  size = 16,
  className,
  children,
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const IconDashboard = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 8.5 8 3.5l5.5 5" />
    <path d="M3.75 7.75V13h8.5V7.75" />
  </Svg>
);

export const IconSeries = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2.5 14 5l-6 2.5L2 5l6-2.5Z" />
    <path d="M2 8l6 2.5L14 8" />
    <path d="M2 11l6 2.5L14 11" />
  </Svg>
);

export const IconStories = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 2.75h7.5L13 5.25v8H3z" />
    <path d="M5.5 6h5M5.5 8.5h5M5.5 11h3" />
  </Svg>
);

export const IconChapters = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 4h8M5.5 8h8M5.5 12h8" />
    <path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01" />
  </Svg>
);

export const IconTags = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.75 2.75H8l5.25 5.25-5.25 5.25L2.75 8z" />
    <circle cx="5.5" cy="5.5" r="0.9" />
  </Svg>
);

export const IconDrafts = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10.5 2.75 13.25 5.5 6 12.75 3 13.5l.75-3z" />
    <path d="M9.25 4 12 6.75" />
  </Svg>
);

export const IconScheduled = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8.5" r="5.25" />
    <path d="M8 5.75V8.5l2 1.25" />
    <path d="M5.5 2 3.25 3.5M10.5 2l2.25 1.5" />
  </Svg>
);

export const IconGrip = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6" cy="4" r="0.6" fill="currentColor" />
    <circle cx="10" cy="4" r="0.6" fill="currentColor" />
    <circle cx="6" cy="8" r="0.6" fill="currentColor" />
    <circle cx="10" cy="8" r="0.6" fill="currentColor" />
    <circle cx="6" cy="12" r="0.6" fill="currentColor" />
    <circle cx="10" cy="12" r="0.6" fill="currentColor" />
  </Svg>
);

export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3.25v9.5M3.25 8h9.5" />
  </Svg>
);

export const IconExternal = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.5 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7A1.5 1.5 0 0 0 12.5 12V9.5" />
    <path d="M9 3.5h4v4M13 3.5 7.5 9" />
  </Svg>
);

export const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 4.5h10M6 4.5V3h4v1.5M4.25 4.5l.5 8.25h6.5l.5-8.25" />
  </Svg>
);

export const IconQuote = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 4.5C3.9 5.2 3 6.6 3 8.5h2.25v3H2.5v-3C2.5 6 3.6 4.5 5.5 4.5ZM13 4.5C11.4 5.2 10.5 6.6 10.5 8.5h2.25v3H10v-3C10 6 11.1 4.5 13 4.5Z" />
  </Svg>
);

export const IconSceneBreak = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="4" cy="8" r="0.7" fill="currentColor" stroke="none" />
    <circle cx="8" cy="8" r="0.7" fill="currentColor" stroke="none" />
    <circle cx="12" cy="8" r="0.7" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconCalendar = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.5" y="3.5" width="11" height="10" rx="1.25" />
    <path d="M2.5 6.5h11M5.5 2.25v2.5M10.5 2.25v2.5" />
  </Svg>
);

export const IconAlert = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2.75 14.5 13.5h-13z" />
    <path d="M8 6.5v3.25M8 11.75h.01" />
  </Svg>
);

export const IconInfo = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 7.25v3.5M8 5.25h.01" />
  </Svg>
);

export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.25 8.5 6.5 11.5 12.75 4.5" />
  </Svg>
);

export const IconEye = (p: IconProps) => (
  <Svg {...p}>
    <path d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8Z" />
    <circle cx="8" cy="8" r="1.75" />
  </Svg>
);

export const IconConnect = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.25 5.5 4.75 4a2.1 2.1 0 0 0-3 3l2 2a2.1 2.1 0 0 0 3 0" />
    <path d="M9.75 10.5 11.25 12a2.1 2.1 0 0 0 3-3l-2-2a2.1 2.1 0 0 0-3 0" />
    <path d="M5.75 10.25 10.25 5.75" />
  </Svg>
);

/** Two stacked panels: a set of staged content changes awaiting review. */
export const IconChangeSet = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.5" y="6" width="7.5" height="7.5" rx="1.4" />
    <path d="M6 6V4a1.5 1.5 0 0 1 1.5-1.5H12A1.5 1.5 0 0 1 13.5 4v4.5A1.5 1.5 0 0 1 12 10h-2" />
  </Svg>
);
