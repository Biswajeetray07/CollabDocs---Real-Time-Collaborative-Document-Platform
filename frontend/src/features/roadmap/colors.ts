import type { BoardColor } from './model'

interface ColorInfo {
  label: string
  /** The coloured dot in the colour buttons. */
  dot: string
  note: string
  section: string
}

export const colorInfo: Record<BoardColor, ColorInfo> = {
  AMBER: {
    label: 'Yellow',
    dot: 'bg-amber',
    note: 'bg-amber-line text-amber-deep',
    section: 'bg-amber-wash/60 text-amber-deep ring-amber-line',
  },
  CORAL: {
    label: 'Red',
    dot: 'bg-coral',
    note: 'bg-coral-line text-coral-deep',
    section: 'bg-coral-wash/60 text-coral-deep ring-coral-line',
  },
  CYAN: {
    label: 'Green',
    dot: 'bg-cyan',
    note: 'bg-cyan-line text-cyan-deep',
    section: 'bg-cyan-wash/60 text-cyan-deep ring-cyan-line',
  },
  SKY: {
    label: 'Teal',
    dot: 'bg-sky',
    note: 'bg-sky-line text-sky-deep',
    section: 'bg-sky-wash/60 text-sky-deep ring-sky-line',
  },
  GREY: {
    label: 'Grey',
    dot: 'bg-ink-faint',
    note: 'bg-line text-ink',
    section: 'bg-grey-wash/60 text-ink ring-line-strong',
  },
}
