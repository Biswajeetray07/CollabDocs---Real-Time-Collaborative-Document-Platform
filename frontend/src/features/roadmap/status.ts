import type { TopicStatus } from './model'

interface StatusInfo {
  label: string
  /** The coloured dot in the status buttons. */
  dot: string
  /** The box on the board, as a main topic and as a subtopic. */
  main: string
  sub: string
}

export const statusInfo: Record<TopicStatus, StatusInfo> = {
  // Plain paper until someone starts on it; then teal (under way) and green (done), as in a
  // PRD's requirements.
  TODO: {
    label: 'To do',
    dot: 'bg-line-strong',
    main: 'bg-canvas text-ink-strong ring-line-strong',
    sub: 'bg-canvas text-ink-strong ring-line-strong',
  },
  IN_PROGRESS: {
    label: 'In progress',
    dot: 'bg-sky',
    main: 'bg-sky-wash text-sky-deep ring-sky-line',
    sub: 'bg-sky-wash text-sky-deep ring-sky-line',
  },
  DONE: {
    label: 'Done',
    dot: 'bg-cyan',
    main: 'bg-cyan-wash text-cyan-deep ring-cyan-line',
    sub: 'bg-cyan-wash text-cyan-deep ring-cyan-line',
  },
  SKIPPED: {
    label: 'Skipped',
    dot: 'bg-ink-faint',
    main: 'bg-grey-wash text-ink-muted ring-line-strong line-through',
    sub: 'bg-grey-wash text-ink-muted ring-line-strong line-through',
  },
}
