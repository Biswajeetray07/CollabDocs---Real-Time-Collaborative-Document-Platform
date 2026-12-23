import type { SVGProps } from 'react'

/**
 * Inline line icons (24px grid, 1.75 stroke), drawn for this app so no icon package is needed.
 * Size them with classes (`size-4`); they inherit the text colour and are hidden from screen
 * readers, so the control that holds one needs its own label.
 */
type IconProps = SVGProps<SVGSVGElement>

function Icon({ children, ...props }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  )
}

export function SearchIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </Icon>
  )
}

export function GridIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </Icon>
  )
}

export function RowsIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="4" y="4.5" width="16" height="6" rx="1.5" />
      <rect x="4" y="13.5" width="16" height="6" rx="1.5" />
    </Icon>
  )
}

export function BellIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15Z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </Icon>
  )
}

export function PlusIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  )
}

export function MenuIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Icon>
  )
}

/** A clock with an arrow going back: version history. */
export function HistoryIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9" />
      <path d="M4.5 4.5V9H9" />
      <path d="M12 8v4l2.5 2" />
    </Icon>
  )
}

/** A keyboard: the list of keyboard shortcuts. */
export function KeyboardIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8" />
    </Icon>
  )
}

/** A pulse line: the workspace activity feed. */
export function ActivityIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
    </Icon>
  )
}

/** A window with its left column: shows or hides the navigation. */
export function SidebarIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M9.5 4.5v15" />
    </Icon>
  )
}

export function CloseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Icon>
  )
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  )
}

export function CheckIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </Icon>
  )
}

export function AlertIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5M12 16.5h.01" />
    </Icon>
  )
}

export function InfoIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.5h.01" />
    </Icon>
  )
}

export function HomeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1Z" />
    </Icon>
  )
}

export function DocumentIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5Z" />
      <path d="M13.5 3.5V8h4.5M8.5 12.5h7M8.5 16h5" />
    </Icon>
  )
}

/** Boxes joined by lines: a roadmap. */
export function RoadmapIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="8" y="3.5" width="8" height="5" rx="1.5" />
      <rect x="3" y="15.5" width="7.5" height="5" rx="1.5" />
      <rect x="13.5" y="15.5" width="7.5" height="5" rx="1.5" />
      <path d="M12 8.5V12M6.75 15.5V12h10.5v3.5" />
    </Icon>
  )
}

/** A clipboard with a ticked requirement: a PRD. */
export function PrdIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 5H6.5A1.5 1.5 0 0 0 5 6.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V6.5A1.5 1.5 0 0 0 17.5 5H15" />
      <rect x="9" y="3.5" width="6" height="3.5" rx="1" />
      <path d="m8.75 13.5 2.25 2.25 4.25-4.5" />
    </Icon>
  )
}

/** A graduation cap: a research paper. */
export function ResearchPaperIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 5 2.5 9.5 12 14l9.5-4.5Z" />
      <path d="M6.5 11.5v4.75c1.5 1.5 3.4 2.25 5.5 2.25s4-.75 5.5-2.25V11.5M21.5 9.5V15" />
    </Icon>
  )
}

/** A page with a person on it: a resume. */
export function ResumeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="5" y="3.5" width="14" height="17" rx="1.5" />
      <circle cx="12" cy="8.75" r="1.75" />
      <path d="M8.75 13.75c.5-1.5 1.7-2.25 3.25-2.25s2.75.75 3.25 2.25M8.5 17h7" />
    </Icon>
  )
}

/** A page being written: a blog post. */
export function BlogPostIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M19 11.5V19a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 19V7a1.5 1.5 0 0 1 1.5-1.5H12" />
      <path d="m18 3.5 2.5 2.5-8 8-3.25.75L10 11.5Z" />
    </Icon>
  )
}

export function EyeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </Icon>
  )
}

export function EyeOffIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10.6 5.6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.6 6.6C3.9 8.3 2.5 12 2.5 12S6 18.5 12 18.5c1.9 0 3.5-.6 4.9-1.5" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M4 4l16 16" />
    </Icon>
  )
}

export function FolderIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z" />
    </Icon>
  )
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m9.5 6 6 6-6 6" />
    </Icon>
  )
}

export function UsersIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="9" cy="8.5" r="3.25" />
      <path d="M3 19c.6-3 3-4.75 6-4.75S14.4 16 15 19" />
      <path d="M15.5 5.6a3.25 3.25 0 0 1 0 5.8M17.5 14.6c1.7.6 3 2.1 3.5 4.4" />
    </Icon>
  )
}

export function MoreIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="6" cy="12" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="18" cy="12" r="1" fill="currentColor" />
    </Icon>
  )
}

export function SettingsIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </Icon>
  )
}

export function LogOutIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M14 4.5H6.5a1.5 1.5 0 0 0-1.5 1.5v12a1.5 1.5 0 0 0 1.5 1.5H14" />
      <path d="M10 12h10.5M17 8.5l3.5 3.5-3.5 3.5" />
    </Icon>
  )
}

export function MailIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="5.5" width="17" height="13" rx="1.5" />
      <path d="m4 7 8 6 8-6" />
    </Icon>
  )
}

export function RefreshIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v4h-4" />
    </Icon>
  )
}

// ─── Editor toolbar ──────────────────────────────────────────────────────────

export function BulletListIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20" />
      <circle cx="5" cy="6.5" r="0.9" fill="currentColor" />
      <circle cx="5" cy="12" r="0.9" fill="currentColor" />
      <circle cx="5" cy="17.5" r="0.9" fill="currentColor" />
    </Icon>
  )
}

export function OrderedListIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10 6.5h10M10 12h10M10 17.5h10" />
      <path d="M4.5 5 5.75 4v5" />
      <path d="M4.25 14.25a1.4 1.4 0 0 1 2.6.6c0 1-2.6 2.15-2.6 3.15h2.75" />
    </Icon>
  )
}

export function TaskListIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="4.5" width="5" height="5" rx="1" />
      <path d="m4.75 7 1 1 1.75-2" />
      <rect x="3.5" y="14.5" width="5" height="5" rx="1" />
      <path d="M12 7h8.5M12 17h8.5" />
    </Icon>
  )
}

export function QuoteIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 5.5v13" />
      <path d="M9.5 8h10M9.5 12h10M9.5 16h6" />
    </Icon>
  )
}

export function CodeBlockIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="m9.5 10-2 2 2 2M14.5 10l2 2-2 2" />
    </Icon>
  )
}

export function DividerIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3.5 12h17" />
      <path d="M7 7.5h10M7 16.5h10" strokeOpacity="0.4" />
    </Icon>
  )
}

export function LinkIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10.5 13.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1" />
      <path d="M13.5 10.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1" />
    </Icon>
  )
}

/** An arrow leaving a box: open a link in a new tab. */
export function OpenLinkIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M13.5 4.5h6v6M19.5 4.5l-8.5 8.5" />
      <path d="M17.5 13.5V18a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V8A1.5 1.5 0 0 1 6 6.5h4.5" />
    </Icon>
  )
}

export function TableIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M3.5 9.5h17M3.5 14.5h17M12 9.5v10" />
    </Icon>
  )
}

/** An arrow down onto a line: export the document as a file. */
export function DownloadIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
      <path d="M4.5 19.5h15" />
    </Icon>
  )
}

export function UndoIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M8.5 5 4.5 9l4 4" />
      <path d="M4.5 9h10a5 5 0 0 1 0 10H11" />
    </Icon>
  )
}

export function RedoIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m15.5 5 4 4-4 4" />
      <path d="M19.5 9h-10a5 5 0 0 0 0 10H13" />
    </Icon>
  )
}

export function TrashIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V5.2a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7" />
      <path d="M6.5 7l.8 11.6a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4L17.5 7" />
      <path d="M10.2 10.8v5.4M13.8 10.8v5.4" />
    </Icon>
  )
}

export function CommentIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-7.5L7 20.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5Z" />
      <path d="M8 10h8M8 13.2h5" />
    </Icon>
  )
}

/** Two speech bubbles: the workspace chat (a single bubble is comments). */
export function ChatIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 4.5h10a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3h-1A1.5 1.5 0 0 1 3 12V6a1.5 1.5 0 0 1 1.5-1.5Z" />
      <path d="M16 9h3.5A1.5 1.5 0 0 1 21 10.5v6a1.5 1.5 0 0 1-1.5 1.5h-1v3L15 18h-4.5A1.5 1.5 0 0 1 9 16.5v-1" />
    </Icon>
  )
}

export function SendIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 12 3.6 5.2a.8.8 0 0 1 1.1-.85l15.1 6.9a.8.8 0 0 1 0 1.46l-15.1 6.9a.8.8 0 0 1-1.1-.85L4.5 12Z" />
      <path d="M4.5 12h7" />
    </Icon>
  )
}

export function ReplyIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9.5 6.5 4.5 11.5l5 5" />
      <path d="M4.5 11.5h9a6 6 0 0 1 6 6v1" />
    </Icon>
  )
}

/** A four-pointed star and a small one: the assistant. */
export function SparkleIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10 3.5c.6 3.6 2.4 5.4 6 6-3.6.6-5.4 2.4-6 6-.6-3.6-2.4-5.4-6-6 3.6-.6 5.4-2.4 6-6Z" />
      <path d="M18 14.5c.3 1.6 1 2.3 2.5 2.5-1.5.2-2.2 1-2.5 2.5-.3-1.5-1-2.3-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5Z" />
    </Icon>
  )
}

/** Writing. */
export function PenIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M15.5 5.5 18.5 8.5 9 18l-4 1 1-4Z" />
      <path d="m13.5 7.5 3 3" />
    </Icon>
  )
}

/** Two arrows pressing a line: make text shorter. */
export function ShorterIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 12h16" />
      <path d="M12 3.5v5m-2.5-2.5L12 8.5 14.5 6" />
      <path d="M12 20.5v-5m-2.5 2.5 2.5-2.5 2.5 2.5" />
    </Icon>
  )
}

export function CopyIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </Icon>
  )
}

/** Stop an answer that is being written. */
export function StopIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="7" y="7" width="10" height="10" rx="1.5" />
    </Icon>
  )
}

// ─── Roadmap board ───────────────────────────────────────────────────────────

/** An arrow pointer: select and move. */
export function PointerIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m5.5 4.5 13 5.5-5.5 2-2 5.5Z" />
    </Icon>
  )
}

/** A large box: a main topic. */
export function MainTopicIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="6.5" width="17" height="11" rx="3" />
    </Icon>
  )
}

/** A small box hanging from a line: a subtopic. */
export function SubtopicIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 4.5v7.5a2 2 0 0 0 2 2H10" />
      <rect x="10" y="10.5" width="10.5" height="7" rx="2" />
    </Icon>
  )
}

/** A square with a folded corner: a sticky note. */
export function NoteIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 4.5h12A1.5 1.5 0 0 1 19.5 6v8l-5.5 5.5H6A1.5 1.5 0 0 1 4.5 18V6A1.5 1.5 0 0 1 6 4.5Z" />
      <path d="M19.5 14h-4a1.5 1.5 0 0 0-1.5 1.5v4" />
    </Icon>
  )
}

/** A letter T: plain text. */
export function TextIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5.5 8V5.5h13V8M12 5.5v13M9.5 18.5h5" />
    </Icon>
  )
}

/** An area with a title line: a section. */
export function SectionIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" strokeDasharray="3 3" />
      <path d="M7 8.5h5" />
    </Icon>
  )
}

/** Lines of text: there is more to read. */
export function DetailsIcon(props: IconProps) {
  return (
    <Icon strokeWidth={2.5} {...props}>
      <path d="M4 6.5h16M4 12h16M4 17.5h9" />
    </Icon>
  )
}

/** Boxes lined up on a middle line: tidy up. */
export function TidyIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.5v3M12 11v2.5M12 18v2.5" />
      <rect x="6" y="6.5" width="12" height="4.5" rx="1.5" />
      <rect x="8.5" y="13.5" width="7" height="4.5" rx="1.5" />
    </Icon>
  )
}

export function MinusIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12h14" />
    </Icon>
  )
}

/** A frame around a dot: show everything. */
export function FitIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 8.5v-4h4M15.5 4.5h4v4M19.5 15.5v4h-4M8.5 19.5h-4v-4" />
      <circle cx="12" cy="12" r="2" />
    </Icon>
  )
}

/** Arrows pointing out: full screen. */
export function ExpandIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M14 4.5h5.5V10M19.5 4.5 13.5 10.5M10 19.5H4.5V14M4.5 19.5l6-6" />
    </Icon>
  )
}

/** Arrows pointing in: leave full screen. */
export function CollapseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M19 10.5h-5.5V5M13.5 10.5l6-6M5 13.5h5.5V19M10.5 13.5l-6 6" />
    </Icon>
  )
}

export function ThumbUpIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M7 10v10H4.5A1.5 1.5 0 0 1 3 18.5v-7A1.5 1.5 0 0 1 4.5 10Z" />
      <path d="M7 10l3.5-6.5A2 2 0 0 1 14 5v4h4.6a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.4 20H7" />
    </Icon>
  )
}

export function ThumbDownIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M17 14V4h2.5A1.5 1.5 0 0 1 21 5.5v7a1.5 1.5 0 0 1-1.5 1.5Z" />
      <path d="M17 14l-3.5 6.5A2 2 0 0 1 10 19v-4H5.4a2 2 0 0 1-2-2.3l1.2-7A2 2 0 0 1 6.6 4H17" />
    </Icon>
  )
}
