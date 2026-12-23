import type { CSSProperties } from 'react'
import { CheckIcon } from '@/components/icons'
import { PRESENCE_COLORS } from '@/features/editor/presence'
import { cn } from '@/lib/cn'
import { useScrollProgress } from './use-scroll-progress'

/** The board is drawn on this many units; everything on it is placed in them. */
const WIDTH = 640
const HEIGHT = 420

type Status = 'todo' | 'doing' | 'done'

const looks: Record<Status, string> = {
  todo: 'bg-canvas text-ink-strong ring-line-strong',
  doing: 'bg-sky-wash text-sky-deep ring-sky-line',
  done: 'bg-cyan-wash text-cyan-deep ring-cyan-line',
}

const topics: { title: string; x: number; y: number; status: Status; main?: boolean }[] = [
  { title: 'HTML', x: 90, y: 56, status: 'done', main: true },
  { title: 'CSS', x: 90, y: 188, status: 'doing', main: true },
  { title: 'JavaScript', x: 90, y: 320, status: 'todo', main: true },
  { title: 'Tags', x: 360, y: 34, status: 'done' },
  { title: 'Forms', x: 360, y: 96, status: 'done' },
  { title: 'Flexbox', x: 360, y: 192, status: 'doing' },
]

/** Solid between main topics, dotted to a subtopic, as on a real board. */
const lines = [
  { d: 'M165 100 V188' },
  { d: 'M165 232 V320' },
  { d: 'M240 78 C300 78 300 52 360 52', dotted: true },
  { d: 'M240 78 C300 78 300 114 360 114', dotted: true },
  { d: 'M240 210 H360', dotted: true },
]

const at = (x: number, y: number): CSSProperties => ({
  left: `${(x / WIDTH) * 100}%`,
  top: `${(y / HEIGHT) * 100}%`,
})

/** How far a layer drifts while the board crosses the window: nearer things move more. */
const drift = (pixels: number): CSSProperties => ({
  translate: `0 calc((var(--p, 0.5) - 0.5) * ${-pixels}px)`,
})

/**
 * A roadmap board in depth: its dotted ground, the topics with their lines, a sticky note and a
 * teammate's pointer each move a little differently as you scroll past. Decoration: not read out.
 */
export function SampleBoard({ className }: { className?: string }) {
  const board = useScrollProgress<HTMLDivElement>('through')
  const teammate = PRESENCE_COLORS[5]

  return (
    <div
      ref={board}
      aria-hidden="true"
      style={{ aspectRatio: `${WIDTH} / ${HEIGHT}` }}
      className={cn(
        'relative overflow-hidden rounded-panel text-small shadow-sheet select-none landing-dots',
        className,
      )}
    >
      {/* Topics and their lines move as one, so the lines stay joined. */}
      <div className="absolute inset-0" style={drift(50)}>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="absolute inset-0 size-full fill-none">
          {lines.map(({ d, dotted }) => (
            <path
              key={d}
              d={d}
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              strokeWidth={dotted ? 2 : 3}
              strokeDasharray={dotted ? '1 7' : undefined}
              className="stroke-sky-line"
            />
          ))}
        </svg>
        {topics.map(({ title, x, y, status, main }) => (
          <div
            key={title}
            style={{ ...at(x, y), width: `${((main ? 150 : 120) / WIDTH) * 100}%` }}
            className={cn(
              'absolute flex items-center justify-center text-center',
              main
                ? 'rounded-panel py-3 font-semibold shadow-popover ring-2'
                : 'rounded-card py-2 font-medium ring-1',
              looks[status],
            )}
          >
            {title}
            {status === 'done' && (
              <span className="absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full bg-cyan-deep text-white">
                <CheckIcon className="size-3.5" />
              </span>
            )}
          </div>
        ))}
      </div>

      <p
        style={{ ...at(486, 236), ...drift(130) }}
        className="absolute w-[19%] rotate-3 rounded-chip bg-amber-line p-3 text-amber-deep shadow-popover"
      >
        Review after each topic
      </p>

      <div style={{ ...at(300, 286), ...drift(200) }} className="absolute">
        <svg viewBox="0 0 16 16" className="size-4" style={{ color: teammate }}>
          <path d="M1 1l5 13 2.5-5.5L14 6Z" fill="currentColor" stroke="white" strokeLinejoin="round" />
        </svg>
        <span
          className="ml-3 block w-max rounded-chip px-1.5 py-0.5 text-micro font-semibold text-white"
          style={{ backgroundColor: teammate }}
        >
          Meera
        </span>
      </div>
    </div>
  )
}
