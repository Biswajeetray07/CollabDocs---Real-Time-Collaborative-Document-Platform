import { SparkleIcon } from '@/components/icons'
import { stampStyles } from '@/components/ui/band-styles'
import { Tag } from '@/components/ui/tag'
import { PRESENCE_COLORS } from '@/features/editor/presence'
import { cn } from '@/lib/cn'

interface PrdSheetProps {
  /**
   * How far the page has come: 0 two people writing, 1 a comment on it, 2 the assistant's
   * suggestion, 3 accepted and approved.
   */
  step: number
  className?: string
}

const priya = PRESENCE_COLORS[1]
const arjun = PRESENCE_COLORS[3]

const requirements = [
  { id: 'R1', text: 'The total is visible on every step', must: true },
  { id: 'R2', text: 'The delivery address fills the billing address', must: true },
  { id: 'R3', text: 'Pay without creating an account', must: false },
]

/** A small PRD drawn with the app's own parts, as the app shows it. Decoration: not read out. */
export function PrdSheet({ step, className }: PrdSheetProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative rounded-panel bg-canvas p-6 text-ink shadow-sheet select-none sm:p-9',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="font-display text-title font-bold text-ink-strong">Checkout redesign</p>
          <p className="flex items-center gap-2 text-small text-ink-muted">
            <Tag tone="sky">PRD</Tag>
            Owner: Priya Nair
          </p>
        </div>
        {/* Pressed on at the end, like a stamp coming down. */}
        <p
          className={cn(
            stampStyles,
            'transition-[scale,opacity] duration-500 ease-out',
            step < 3 && 'scale-150 opacity-0',
          )}
        >
          Approved
        </p>
      </div>

      <p className="mt-7 font-display text-heading font-bold text-ink-strong">Problem</p>
      <p className="mt-2 text-body-lg">
        {step === 2 ? (
          <>
            <span className="edit-removed">One in three shoppers leaves at the payment step.</span>{' '}
            <span className="edit-added">A third of shoppers leave at payment.</span>
          </>
        ) : step === 3 ? (
          'A third of shoppers leave at payment.'
        ) : (
          'One in three shoppers leaves at the payment step.'
        )}{' '}
        <span style={{ backgroundColor: `color-mix(in oklab, ${priya} 18%, transparent)` }}>
          The form asks for the same address twice
        </span>
        <Caret name="Priya" color={priya} /> and{' '}
        <span className={cn(step >= 1 && 'comment-highlight')}>
          hides the total until the last screen
        </span>
        .
        <Caret name="Arjun" color={arjun} />
      </p>

      {/* Its room is kept, so the page below it never jumps. */}
      <p
        className={cn(
          'mt-3 flex flex-wrap items-center gap-2 text-small text-ink-muted transition-opacity duration-300',
          step !== 2 && 'opacity-0',
        )}
      >
        <SparkleIcon className="size-4 text-brand-deep" />
        The assistant suggests 1 change
        <span className="rounded-field bg-primary px-2.5 py-1 font-medium text-on-primary">
          Accept
        </span>
        <span className="rounded-field px-2.5 py-1 font-medium text-ink-strong shadow-edge">
          Reject
        </span>
      </p>

      <ul className="mt-5 flex flex-col text-small">
        {requirements.map(({ id, text, must }) => (
          <li key={id} className="flex items-baseline gap-3 border-t border-line py-2.5">
            <span className="font-mono text-caption text-ink-muted">{id}</span>
            <span className="min-w-0 flex-1">{text}</span>
            <span
              className={cn(
                'rounded-chip px-1.5 py-0.5 text-caption font-medium',
                must ? 'bg-ink-strong text-canvas' : 'text-ink-strong ring-1 ring-line-strong ring-inset',
              )}
            >
              {must ? 'Must' : 'Should'}
            </span>
          </li>
        ))}
      </ul>

      {/* The conversation about the marked words, beside them. */}
      <div
        className={cn(
          'absolute right-3 bottom-40 flex w-56 flex-col gap-1.5 rounded-card bg-canvas p-3 text-small shadow-popover ring-2 ring-amber transition-[opacity,translate] duration-500 ease-out ring-inset sm:-right-6',
          step < 1 && 'translate-y-3 opacity-0',
        )}
      >
        <p className="flex items-center gap-2 font-medium text-ink-strong">
          <span
            className="flex size-5 items-center justify-center rounded-full text-micro font-semibold text-white"
            style={{ backgroundColor: arjun }}
          >
            A
          </span>
          Arjun Mehta
        </p>
        <p>Do we know how many of them come back later?</p>
      </div>
    </div>
  )
}

/** A teammate's caret with their name above it, as in a live document. */
function Caret({ name, color }: { name: string; color: string }) {
  return (
    <span className="relative ml-px border-l-2" style={{ borderColor: color }}>
      <span
        className="absolute bottom-full -left-0.5 rounded-chip px-1.5 text-micro font-semibold whitespace-nowrap text-white"
        style={{ backgroundColor: color }}
      >
        {name}
      </span>
    </span>
  )
}
