import { progressOf, type Topic } from '../model'

/** "4 of 12 done", shared by everyone. */
export function RoadmapProgress({ topics }: { topics: Topic[] }) {
  const { done, total, skipped } = progressOf(topics)
  const percent = total === 0 ? 0 : Math.round((done / total) * 100)

  return (
    <div className="flex min-w-0 items-center gap-3">
      <div
        role="progressbar"
        aria-label="Roadmap progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 w-24 shrink-0 overflow-hidden rounded-full bg-surface-soft sm:w-40"
      >
        {/* A full bar, slid in from the left: moving it costs the browser no layout. */}
        <div
          style={{ translate: `${percent - 100}% 0` }}
          className="h-full rounded-full bg-cyan transition-[translate] duration-300 ease-out"
        />
      </div>
      <p className="truncate text-small text-ink-muted">
        <span className="font-medium text-ink-strong">
          {done} of {total}
        </span>{' '}
        done
        {skipped > 0 && `, ${skipped} skipped`}
      </p>
    </div>
  )
}
