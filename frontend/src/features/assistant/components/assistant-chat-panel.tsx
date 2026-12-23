import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  CloseIcon,
  DocumentIcon,
  PlusIcon,
  SendIcon,
  SparkleIcon,
  StopIcon,
} from '@/components/icons'
import { SidePanel } from '@/components/layout/side-panel'
import { IconButton } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { blogKey } from '@/features/blog/hooks'
import type { BlogDetails } from '@/features/blog/types'
import { documentKeys, useDocument } from '@/features/documents/queries'
import type { DocumentItem } from '@/features/documents/types'
import { sourceSummary } from '@/features/paper/citations'
import { paperKey } from '@/features/paper/hooks'
import type { PaperDetails, PaperSource } from '@/features/paper/types'
import { ImportResumeDialog } from '@/features/resume/components/import-resume-dialog'
import { cn } from '@/lib/cn'
import type { AssistantCard, CardPlace } from '../cards'
import { useAssistantChat } from '../chat-store'
import {
  captureDocument,
  getActiveDocument,
  onAskAboutSelection,
  subscribeActiveDocument,
  type ActiveDocument,
} from '../editor-bridge'
import { chooseModel, models, useModelChoice } from '../model-choice'
import type { AssistantInput, Tone } from '../types'
import { AssistantMessageView } from './assistant-message'
import { CardGrid } from './card-grid'
import { ModelMenu } from './model-menu'

/** Matches the backend's limit on one message. */
const MAX_INPUT = 8_000

const intros: Record<CardPlace, string> = {
  selection: 'Work on the text you selected, or ask anything.',
  document: 'Ask about this document, or pick a quick action.',
  prd: 'Let me draft this PRD with you, or ask about it.',
  blog: 'Let me draft this post with you, or ask about it.',
  paper: 'Let me guide you through this paper step by step, or structure text you pasted into it.',
  resume: 'Import your old resume, let me write with you, or fit it to a job.',
  roadmap: 'Ask about this roadmap, or pick a quick action.',
  none: 'Ask anything, or let me draft something for you.',
}

const placeholders: Record<CardPlace, string> = {
  selection: 'Ask about this document…',
  document: 'Ask about this document…',
  prd: 'Ask about this PRD…',
  blog: 'Ask about this post…',
  paper: 'Ask about this paper…',
  resume: 'Ask about this resume…',
  roadmap: 'Ask about this roadmap…',
  none: 'Ask the assistant…',
}

/** "lecun2015deep: Deep learning (LeCun et al., 2015 · Nature)", at most as long as is accepted. */
const sourceLine = (source: PaperSource) =>
  `${source.id}: ${source.title.slice(0, 150)} (${sourceSummary(source)})`.slice(0, 300)

function placeOf(document: ActiveDocument | null): CardPlace {
  if (!document) return 'none'
  if (document.type === 'ROADMAP') return 'roadmap'
  if (document.hasSelection) return 'selection'
  if (document.type === 'PRD') return 'prd'
  if (document.type === 'RESEARCH_PAPER') return 'paper'
  if (document.type === 'RESUME') return 'resume'
  return document.type === 'BLOG_POST' ? 'blog' : 'document'
}

interface AssistantChatPanelProps {
  workspaceId: string
  active: boolean
  onClose: () => void
}

/** The assistant in the side panel: quick-action cards, the conversation, and the input. */
export default function AssistantChatPanel({ workspaceId, active, onClose }: AssistantChatPanelProps) {
  const [{ messages, busy }, chat] = useAssistantChat(workspaceId)
  const openDocument = useSyncExternalStore(subscribeActiveDocument, getActiveDocument)
  const queryClient = useQueryClient()
  const { chosen, locked } = useModelChoice()
  /** When the chosen model can be used again, once it has reached its limit. */
  const lockedUntil = locked[chosen]
  const [useDocumentText, setUseDocumentText] = useState(true)
  const [text, setText] = useState('')
  const [pendingCard, setPendingCard] = useState<AssistantCard | null>(null)
  const [showCards, setShowCards] = useState(false)
  const [importing, setImporting] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const logRef = useRef<HTMLDivElement>(null)

  const document = useDocumentText ? openDocument : null
  const place = placeOf(document)
  const content = text.trim()

  // "Ask AI" beside selected text: show the cards for the selection, ready to type a question.
  useEffect(
    () =>
      onAskAboutSelection(() => {
        setUseDocumentText(true)
        setPendingCard(null)
        setShowCards(true)
        // After the panel has opened (it may have been hidden behind another one).
        requestAnimationFrame(() => inputRef.current?.focus())
      }),
    [],
  )

  // Follow the answer as it streams in, unless you scrolled up to read something.
  const lastContent = messages.at(-1)?.content
  useEffect(() => {
    const log = logRef.current
    if (log && log.scrollHeight - log.scrollTop - log.clientHeight < 120) {
      log.scrollTop = log.scrollHeight
    }
  }, [messages.length, lastContent])

  /** The open document as it is now, unless you switched it off. */
  function capture() {
    if (!document) return null
    const key = documentKeys.document(workspaceId, document.documentId)
    const captured = captureDocument(
      queryClient.getQueryData<DocumentItem>(key)?.name || 'Untitled document',
    )
    if (!captured?.document) return captured
    // Only a blog post has the first, and only a paper the second.
    const { documentId } = document
    const blog = queryClient.getQueryData<BlogDetails>(blogKey(workspaceId, documentId))
    const paper = queryClient.getQueryData<PaperDetails>(paperKey(workspaceId, documentId))
    return {
      ...captured,
      document: {
        ...captured.document,
        ...(blog && { post: { summary: blog.summary, tags: blog.tags } }),
        ...(paper && { paper: { format: paper.format, sources: paper.sources.map(sourceLine) } }),
      },
    }
  }

  function send(input: Pick<AssistantInput, 'text' | 'card' | 'tone'>) {
    chat.send({ ...input, ...capture() })
    setShowCards(false)
  }

  function runCard(card: AssistantCard, tone?: Tone) {
    send({
      text: tone ? `Rewrite the selection in a ${tone} tone` : (card.message ?? card.label),
      card: card.card,
      tone: tone ?? null,
    })
  }

  function fillCard(card: AssistantCard) {
    setPendingCard(card)
    setShowCards(false)
    inputRef.current?.focus()
  }

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!content || content.length > MAX_INPUT || busy || lockedUntil) return
    send({ text: (pendingCard?.prefix ?? '') + content, card: pendingCard?.card ?? null })
    setText('')
    setPendingCard(null)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  const cards = (
    <CardGrid
      place={place}
      canEdit={document?.canEdit ?? false}
      disabled={busy || lockedUntil !== undefined}
      onRun={runCard}
      onFill={fillCard}
      onImport={() => setImporting(true)}
    />
  )

  return (
    <SidePanel title="Assistant" icon={<SparkleIcon className="size-5" />} active={active} onClose={onClose}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line-soft px-3 py-2">
        {openDocument ? (
          <DocumentChip
            workspaceId={workspaceId}
            documentId={openDocument.documentId}
            withSelection={openDocument.hasSelection}
            on={useDocumentText}
            onToggle={() => setUseDocumentText((value) => !value)}
          />
        ) : (
          <span className="text-caption text-ink-faint">No document open</span>
        )}
        <IconButton
          label="New chat"
          size="sm"
          disabled={messages.length === 0}
          onClick={() => {
            chat.clear()
            setShowCards(false)
          }}
        >
          <PlusIcon className="size-4" />
        </IconButton>
      </div>

      <div
        ref={logRef}
        role="log"
        aria-label="Conversation with the assistant"
        aria-busy={busy}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4"
      >
        {messages.length === 0 ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h3 className="font-display text-subheading font-semibold text-ink-strong">
                How can I help?
              </h3>
              <p className="text-small text-ink-muted">
                {intros[place]}
              </p>
            </div>
            {cards}
          </div>
        ) : (
          messages.map((message, index) => (
            <AssistantMessageView
              key={message.id}
              message={message}
              workspaceId={workspaceId}
              isLast={index === messages.length - 1 && !busy}
              onRegenerate={() => chat.regenerate(capture())}
              onAskAuto={() => chat.regenerate(capture(), 'auto')}
              onRate={(rating) => chat.rate(message.id, rating)}
              onShowEdits={() => chat.showEdits(message.id)}
              onAnswer={(answer) => send({ text: answer })}
            />
          ))
        )}
      </div>

      <form onSubmit={submit} className="flex shrink-0 flex-col gap-2 border-t border-line-soft p-3">
        {messages.length > 0 && (
          <>
            <button
              type="button"
              aria-expanded={showCards}
              onClick={() => setShowCards((value) => !value)}
              className="inline-flex items-center gap-1.5 self-start text-caption font-medium text-ink-muted hover:text-ink-strong"
            >
              <SparkleIcon className="size-3.5" />
              Quick actions
            </button>
            {showCards && cards}
          </>
        )}

        {lockedUntil && (
          <Notice tone="warning">
            {models[chosen].label} has reached its limit. Available again {lockedUntil}.{' '}
            <button type="button" onClick={() => chooseModel('auto')}>
              Switch to Auto
            </button>
          </Notice>
        )}

        {pendingCard && (
          <div className="flex items-center gap-1.5 self-start rounded-chip bg-sky-wash py-0.5 pr-0.5 pl-2 text-caption font-medium text-sky-deep">
            {pendingCard.label}
            <IconButton label="Cancel" size="sm" className="size-6" onClick={() => setPendingCard(null)}>
              <CloseIcon className="size-3" />
            </IconButton>
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            aria-label="Ask the assistant"
            placeholder={pendingCard?.placeholder ?? placeholders[place]}
            aria-invalid={content.length > MAX_INPUT || undefined}
            className="field-sizing-content max-h-40 min-h-10 flex-1 resize-none rounded-field bg-canvas px-3 py-2 text-small text-ink ring-1 ring-line ring-inset placeholder:text-ink-faint focus:ring-2 focus:ring-sky focus:outline-none"
          />
          {busy ? (
            <IconButton label="Stop" variant="secondary" onClick={() => chat.stop()}>
              <StopIcon className="size-4" />
            </IconButton>
          ) : (
            <IconButton
              type="submit"
              label="Send"
              variant="primary"
              disabled={!content || content.length > MAX_INPUT || lockedUntil !== undefined}
            >
              <SendIcon className="size-4" />
            </IconButton>
          )}
        </div>
        <ModelMenu />
        <p className="text-micro text-ink-faint">
          Answers are written by AI and can be wrong. What you send is processed by the AI services
          of Groq or NVIDIA.
        </p>
      </form>

      {document?.type === 'RESUME' && document.canEdit && (
        <ImportResumeDialog
          open={importing}
          onClose={() => setImporting(false)}
          workspaceId={workspaceId}
          documentId={document.documentId}
          onSort={(oldText) =>
            send({ text: `Sort my old resume into this one:\n\n${oldText}`, card: 'import_resume' })
          }
        />
      )}
    </SidePanel>
  )
}

/** Which document the assistant reads; click to stop (or start) sending it. */
function DocumentChip({
  workspaceId,
  documentId,
  withSelection,
  on,
  onToggle,
}: {
  workspaceId: string
  documentId: string
  withSelection: boolean
  on: boolean
  onToggle: () => void
}) {
  const name = useDocument(workspaceId, documentId).data?.name ?? 'This document'

  return (
    <button
      type="button"
      aria-pressed={on}
      title={on ? 'The assistant reads this document. Click to stop.' : 'Click to let the assistant read this document.'}
      onClick={onToggle}
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 rounded-chip px-2 py-1 text-caption ring-1 ring-inset transition-colors',
        on
          ? 'bg-sky-wash font-medium text-sky-deep ring-sky-line'
          : 'text-ink-muted line-through ring-line-soft hover:text-ink-strong',
      )}
    >
      <DocumentIcon className="size-3.5 shrink-0" />
      <span className="truncate">
        {name}
        {on && withSelection && ' · selection'}
      </span>
    </button>
  )
}
