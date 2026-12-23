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
  TODO: {
    label: 'To do',
    dot: 'bg-sky-line',
    main: 'bg-sky-wash text-sky-deep ring-sky-line',
    sub: 'bg-canvas text-ink-strong ring-line-strong',
  },
  IN_PROGRESS: {
    label: 'In progress',
    dot: 'bg-amber',
    main: 'bg-amber-wash text-amber-deep ring-amber-line',
    sub: 'bg-amber-wash text-amber-deep ring-amber-line',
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
