import { useState, type ReactNode } from 'react'
import {
  BulletListIcon,
  ChatIcon,
  CheckIcon,
  ChevronDownIcon,
  CommentIcon,
  DocumentIcon,
  HistoryIcon,
  InfoIcon,
  PenIcon,
  RoadmapIcon,
  SearchIcon,
  ShorterIcon,
  SparkleIcon,
  SubtopicIcon,
  TaskListIcon,
} from '@/components/icons'
import { cn } from '@/lib/cn'
import { cardsFor, TONES, type AssistantCard, type CardIcon, type CardPlace } from '../cards'
import type { Tone } from '../types'

const icons: Record<CardIcon, ReactNode> = {
  summary: <BulletListIcon className="size-4" />,
  checklist: <TaskListIcon className="size-4" />,
  question: <ChatIcon className="size-4" />,
  pen: <PenIcon className="size-4" />,
  shorter: <ShorterIcon className="size-4" />,
  clearer: <SparkleIcon className="size-4" />,
  grammar: <CheckIcon className="size-4" />,
  tone: <ChatIcon className="size-4" />,
  explain: <InfoIcon className="size-4" />,
  comments: <CommentIcon className="size-4" />,
  history: <HistoryIcon className="size-4" />,
  search: <SearchIcon className="size-4" />,
  document: <DocumentIcon className="size-4" />,
  roadmap: <RoadmapIcon className="size-4" />,
  subtopic: <SubtopicIcon className="size-4" />,
}

interface CardGridProps {
  place: CardPlace
  canEdit: boolean
  disabled: boolean
  onRun: (card: AssistantCard, tone?: Tone) => void
  onFill: (card: AssistantCard) => void
  /** Asks for the old resume. */
  onImport: () => void
}

/** The quick actions for where you are: two in a row, the rest under "More". */
export function CardGrid({ place, canEdit, disabled, onRun, onFill, onImport }: CardGridProps) {
  const { grid, more } = cardsFor(place, canEdit)
  const [showMore, setShowMore] = useState(false)
  const [choosingTone, setChoosingTone] = useState<AssistantCard | null>(null)

  function choose(card: AssistantCard) {
    if (card.mode === 'tone') setChoosingTone(card)
    else if (card.mode === 'fill') onFill(card)
    else if (card.mode === 'import') onImport()
    else onRun(card)
  }

  if (choosingTone) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-caption text-ink-muted">Rewrite the selection in a tone:</p>
        <div className="flex flex-wrap gap-2">
          {TONES.map(({ tone, label }) => (
            <button
              key={tone}
              type="button"
              disabled={disabled}
              onClick={() => {
                setChoosingTone(null)
                onRun(choosingTone, tone)
              }}
              className="rounded-field bg-canvas px-3 py-1.5 text-small text-ink-strong ring-1 ring-line ring-inset hover:bg-surface-soft disabled:opacity-50"
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setChoosingTone(null)}
            className="px-2 py-1.5 text-small text-ink-muted hover:text-ink-strong"
          >
            Cancel
          </button>
        </div>
      </div>
    )
  }

  if (grid.length === 0) return null

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        {[...grid, ...(showMore ? more : [])].map((card) => (
          <button
            key={card.key}
            type="button"
            disabled={disabled}
            onClick={() => choose(card)}
            className="flex min-w-0 items-center gap-2 rounded-card bg-canvas px-3 py-2.5 text-left text-small font-medium text-ink-strong ring-1 ring-line ring-inset transition-colors hover:bg-surface-mist hover:ring-line-strong disabled:opacity-50"
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-field bg-sky-wash text-sky-deep">
              {icons[card.icon]}
            </span>
            <span className="truncate">{card.label}</span>
          </button>
        ))}
      </div>
      {more.length > 0 && (
        <button
          type="button"
          aria-expanded={showMore}
          onClick={() => setShowMore((value) => !value)}
          className="inline-flex items-center gap-1 self-start px-1 text-caption text-ink-muted hover:text-ink-strong"
        >
          {showMore ? 'Less' : 'More'}
          <ChevronDownIcon className={cn('size-3.5 transition-transform', showMore && 'rotate-180')} />
        </button>
      )}
    </div>
  )
}
