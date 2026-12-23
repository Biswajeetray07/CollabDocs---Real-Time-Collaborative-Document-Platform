import { useState } from 'react'
import { cn } from '@/lib/cn'
import { PrdSheet } from './prd-sheet'
import { useScrollProgress } from './use-scroll-progress'

const steps = [
  {
    title: 'Write at the same time',
    text: "Everyone's cursor and selection shows as they type.",
  },
  {
    title: 'Comment on the exact words',
    text: 'A conversation stays beside the text it is about until someone resolves it.',
  },
  {
    title: 'Let the assistant suggest',
    text: 'It marks what it would change. You accept or reject each change.',
  },
  {
    title: 'Approve it',
    text: 'An owner or admin approves the PRD, and that version is kept in its history.',
  },
]

/**
 * The page's one big moment: a PRD stays in place while scrolling takes it from a first draft to
 * approved, a step about every screen. On small screens, and with reduced motion, nothing is
 * held: the steps and the finished page simply follow each other.
 */
export function DraftToApproved() {
  const [step, setStep] = useState(0)
  const track = useScrollProgress<HTMLElement>('held', (progress) => {
    const held = window.matchMedia('(min-width: 48rem)').matches
    setStep(held ? Math.min(steps.length - 1, Math.floor(progress * steps.length)) : steps.length - 1)
  })

  return (
    <section
      ref={track}
      aria-labelledby="draft-to-approved"
      className="motion-safe:md:h-[400svh]"
    >
      <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-20 motion-safe:md:sticky motion-safe:md:top-0 motion-safe:md:h-svh motion-safe:md:py-0 md:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] md:gap-14">
        <div className="flex flex-col gap-8">
          <h2 id="draft-to-approved" className="text-display md:text-hero">
            From first draft to approved
          </h2>
          <ol className="flex flex-col gap-5">
            {steps.map(({ title, text }, index) => (
              <li
                key={title}
                aria-current={index === step ? 'step' : undefined}
                className={cn(
                  'flex flex-col gap-1 border-l-2 pl-4 transition-colors duration-300',
                  index === step ? 'border-sky' : 'border-line',
                  index <= step ? 'text-ink-strong' : 'text-ink-muted',
                )}
              >
                <span className="text-body-lg font-semibold">{title}</span>
                <span className="text-body text-ink-muted">{text}</span>
              </li>
            ))}
          </ol>
        </div>
        <PrdSheet step={step} />
      </div>
    </section>
  )
}
