import { useId, useState, type FormEvent } from 'react'
import { CloseIcon, LinkIcon, TrashIcon } from '@/components/icons'
import { Button, IconButton } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { cleanUrl } from '@/features/editor/clean-url'
import { cn } from '@/lib/cn'
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_LINKS,
  MAX_TITLE_LENGTH,
  type Topic,
  type TopicKind,
  type TopicLink,
} from '../model'
import type { RoadmapStore } from '../roadmap-store'
import { statusInfo } from '../status'
import { StatusButtons } from './status-buttons'

interface TopicDetailsProps {
  topic: Topic
  /** null: read-only. */
  store: RoadmapStore | null
  onClose: () => void
}

const heading = 'text-small font-medium text-ink-strong'

/** What is behind a box: its text, links and status. Everything typed is shared at once. */
export function TopicDetails({ topic, store, onClose }: TopicDetailsProps) {
  return (
    <section
      aria-label={`Details of ${topic.title || 'untitled topic'}`}
      className="absolute inset-x-3 bottom-3 z-10 flex max-h-[65%] animate-rise-in flex-col rounded-panel bg-canvas shadow-dialog ring-1 ring-line sm:inset-x-auto sm:top-3 sm:right-3 sm:max-h-none sm:w-80"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line-soft py-2 pr-2 pl-4">
        <h2 className="text-ui">{topic.kind === 'MAIN' ? 'Main topic' : 'Subtopic'}</h2>
        <IconButton size="sm" label="Close details" onClick={onClose}>
          <CloseIcon className="size-4" />
        </IconButton>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
        {store ? <EditableDetails topic={topic} store={store} /> : <ReadOnlyDetails topic={topic} />}
      </div>
    </section>
  )
}

function ReadOnlyDetails({ topic }: { topic: Topic }) {
  const { label, dot } = statusInfo[topic.status]
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <p className="text-subheading font-semibold wrap-anywhere text-ink-strong">
          {topic.title || 'Untitled topic'}
        </p>
        <p className="flex items-center gap-2 text-small text-ink-muted">
          <span aria-hidden="true" className={cn('size-2.5 rounded-full', dot)} />
          {label}
        </p>
      </div>
      <p className="text-ui wrap-anywhere whitespace-pre-wrap">
        {topic.description || <span className="text-ink-faint">No description.</span>}
      </p>
      {topic.links.length > 0 && <LinkList links={topic.links} />}
    </>
  )
}

const kinds: { kind: TopicKind; label: string }[] = [
  { kind: 'MAIN', label: 'Main topic' },
  { kind: 'SUB', label: 'Subtopic' },
]

function EditableDetails({ topic, store }: { topic: Topic; store: RoadmapStore }) {
  const id = useId()
  const change = (changes: Partial<Omit<Topic, 'id'>>) => store.update(topic.id, changes)

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className={heading}>
          Title
        </label>
        <Input
          id={`${id}-title`}
          maxLength={MAX_TITLE_LENGTH}
          autoComplete="off"
          placeholder="Topic title"
          value={topic.title}
          onChange={(event) => change({ title: event.target.value })}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <p className={heading}>Status</p>
        <StatusButtons status={topic.status} onChange={(status) => change({ status })} />
      </div>

      <div className="flex flex-col gap-1.5">
        <p className={heading}>Type</p>
        <div role="group" aria-label="Type" className="flex rounded-field bg-surface-soft p-1">
          {kinds.map(({ kind, label }) => (
            <button
              key={kind}
              type="button"
              aria-pressed={topic.kind === kind}
              onClick={() => change({ kind })}
              className={cn(
                'h-7 flex-1 rounded-chip text-small transition-colors',
                topic.kind === kind
                  ? 'bg-canvas font-medium text-ink-strong ring-1 ring-line'
                  : 'text-ink-muted hover:text-ink-strong',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-description`} className={heading}>
          Description
        </label>
        <Textarea
          id={`${id}-description`}
          rows={5}
          maxLength={MAX_DESCRIPTION_LENGTH}
          placeholder="What is this about? What should be learned or done?"
          value={topic.description}
          onChange={(event) => change({ description: event.target.value })}
        />
      </div>

      <div className="flex flex-col gap-2">
        <p className={heading}>Links</p>
        {topic.links.length > 0 && (
          <LinkList
            links={topic.links}
            onRemove={(index) => change({ links: topic.links.filter((_, at) => at !== index) })}
          />
        )}
        {topic.links.length < MAX_LINKS && (
          <AddLink onAdd={(link) => change({ links: [...topic.links, link] })} />
        )}
      </div>

      <Button
        variant="danger"
        size="sm"
        className="self-start"
        icon={<TrashIcon className="size-4" />}
        onClick={() => store.remove([topic.id])}
      >
        Delete topic
      </Button>
    </>
  )
}

function LinkList({
  links,
  onRemove,
}: {
  links: TopicLink[]
  onRemove?: (index: number) => void
}) {
  return (
    <ul className="flex flex-col gap-1">
      {links.map((link, index) => (
        <li key={`${index}-${link.url}`} className="flex items-center gap-1">
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            title={link.url}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-field px-2 py-1.5 text-small text-sky-deep hover:bg-sky-wash"
          >
            <LinkIcon className="size-4 shrink-0" />
            <span className="truncate">{link.label || link.url.replace(/^https?:\/\//i, '')}</span>
          </a>
          {onRemove && (
            <IconButton size="sm" label="Remove link" onClick={() => onRemove(index)}>
              <CloseIcon className="size-4" />
            </IconButton>
          )}
        </li>
      ))}
    </ul>
  )
}

function AddLink({ onAdd }: { onAdd: (link: TopicLink) => void }) {
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState('')
  const [invalid, setInvalid] = useState(false)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleaned = cleanUrl(url)
    if (!cleaned) {
      setInvalid(true)
      return
    }
    onAdd({ url: cleaned, label: label.trim() })
    setUrl('')
    setLabel('')
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-2">
      <Input
        aria-label="Link address"
        type="url"
        inputMode="url"
        autoComplete="off"
        placeholder="https://example.com"
        value={url}
        aria-invalid={invalid || undefined}
        onChange={(event) => {
          setUrl(event.target.value)
          setInvalid(false)
        }}
      />
      {invalid && (
        <p role="alert" className="text-small text-coral-deep">
          Enter a web address, like https://example.com.
        </p>
      )}
      {url.trim() && (
        <Input
          aria-label="Link name (optional)"
          maxLength={MAX_TITLE_LENGTH}
          autoComplete="off"
          placeholder="Name (optional)"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
      )}
      <Button type="submit" variant="secondary" size="sm" className="self-start">
        Add link
      </Button>
    </form>
  )
}
