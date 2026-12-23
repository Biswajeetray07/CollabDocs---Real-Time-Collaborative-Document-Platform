import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import {
  CheckIcon,
  CopyIcon,
  DocumentIcon,
  PlusIcon,
  RefreshIcon,
  SparkleIcon,
  ThumbDownIcon,
  ThumbUpIcon,
} from '@/components/icons'
import { Button, IconButton } from '@/components/ui/button'
import { buttonStyles } from '@/components/ui/button-styles'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/components/ui/toast-context'
import { useOptionalDocumentActions } from '@/features/documents/document-actions-context'
import { documentUrl } from '@/features/documents/paths'
import type { DocumentType } from '@/features/documents/types'
import type { DraftAction } from '../chat-store'
import { addToBoard, decideInDocument, insertAnswer, type EditResult } from '../editor-bridge'
import { models } from '../model-choice'
import type { AssistantMessage, Rating } from '../types'
import { CreateDocumentForm } from './create-document-form'
import { DraftCard } from './draft-card'
import { EditsCard } from './edits-card'
import { MarkdownView } from './markdown-view'
import { PostDetailsCard } from './post-details-card'
import { QuestionForm } from './question-form'
import { ReferencesCard } from './references-card'
import { RoadmapOutline } from './roadmap-outline'
import { SourceSearchCard } from './source-search-card'
import { StructureCard } from './structure-card'

const editProblems: Record<Exclude<EditResult, 'done'>, [string, string]> = {
  closed: ['Open the document first', 'The answer goes into the document it was asked about.'],
  'read-only': ["You can't edit this document", 'Copy the answer instead.'],
  changed: ['The selected text has changed', 'Select it again and ask once more.'],
  'topic-gone': ['That topic is no longer on the board', 'It was renamed or deleted. Ask again.'],
}

/** The accept button of a draft, for the types the assistant drafts in place. */
const addLabels: Partial<Record<DocumentType, string>> = {
  PRD: 'Add to PRD',
  BLOG_POST: 'Add to post',
  RESUME: 'Add to resume',
}

const SLOW_AFTER_MS = 10_000

/** Appears when nothing has come for a while: a long draft may only be shown once it is complete. */
function SlowHint() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [])
  if (!slow) return null
  return (
    <p role="status" className="text-caption text-ink-muted">
      Still working. A long draft can take a minute or two.
    </p>
  )
}

interface AssistantMessageViewProps {
  message: AssistantMessage
  workspaceId: string
  /** The latest answer: it can be asked again. */
  isLast: boolean
  onRegenerate: () => void
  /** Asks again with Auto, when the chosen model could not answer. */
  onAskAuto: () => void
  onRate: (rating: Rating) => void
  /** Marks the answer's changes in the document. */
  onShowEdits: () => EditResult
  /** Keeps, discards, shows or inserts the text the answer has for a document. */
  onDraft: (action: DraftAction) => EditResult
  /** Sends the answer to the assistant's question. */
  onAnswer: (text: string) => void
}

export function AssistantMessageView({
  message,
  workspaceId,
  isLast,
  onRegenerate,
  onAskAuto,
  onRate,
  onShowEdits,
  onDraft,
  onAnswer,
}: AssistantMessageViewProps) {
  const toast = useToast()
  // Viewers of the workspace cannot create documents.
  const canCreate = useOptionalDocumentActions()?.canEdit ?? false
  const [creating, setCreating] = useState(false)
  // The document made from this answer: linked instead of offering to create another.
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null)

  const [added, setAdded] = useState(false)

  if (message.role === 'user') {
    return (
      <div className="flex flex-col items-end gap-1">
        {message.quote && (
          <p className="line-clamp-2 max-w-[85%] border-r-2 border-sky pr-2 text-right text-caption text-ink-muted">
            {message.quote}
          </p>
        )}
        {/* A pasted resume or job description scrolls in itself. */}
        <p className="max-h-60 max-w-[85%] overflow-y-auto rounded-card bg-surface-soft px-3 py-2 text-small whitespace-pre-wrap text-ink-strong">
          {message.content}
        </p>
      </div>
    )
  }

  const { content, draft, writing, steps, status, actions, documentId, edits } = message
  const roadmap = message.roadmap ?? writing?.roadmap
  const finished = status === 'done' || status === 'stopped'
  // Once you have gone on, an old question is only read.
  const asking = finished && isLast ? message.questions : undefined
  // Still looking things up: the latest step is the one in progress.
  const lookingUp = status === 'streaming' && !content && !draft && steps.length > 0
  const isWaiting = status === 'streaming' && !content && !draft && !writing

  // What the buttons are about: the text you asked for, not what was said beside it.
  const result = draft?.text ?? content
  const isForNewDocument = draft ? draft.place === 'new' : actions.includes('create_document')

  // Half a rewrite must not take the place of the whole text.
  const canReplace = message.replaceTarget && actions.includes('replace')
  let insertLabel: string | undefined
  if (documentId && draft?.place === 'cursor') insertLabel = 'Insert'
  if (documentId && draft?.place === 'selection' && canReplace) insertLabel = 'Replace selection'

  function handleDraft(action: DraftAction) {
    const outcome = onDraft(action)
    if (outcome !== 'done') toast.error(...editProblems[outcome])
  }

  function report(result: EditResult, success: string) {
    if (result === 'done') toast.success(success)
    else toast.error(...editProblems[result])
  }

  function showEdits(): boolean {
    const result = onShowEdits()
    if (result !== 'done') toast.error(...editProblems[result])
    return result === 'done'
  }

  return (
    <div className="flex gap-2.5">
      {/* Coral: the product's own voice. */}
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-wash text-brand-deep">
        <SparkleIcon className="size-3.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {steps.length > 0 && (
          <ul className="flex flex-col gap-1 text-caption text-ink-faint" aria-label="Steps">
            {steps.map((step, index) => (
              <li key={index} className="flex min-w-0 items-center gap-1.5">
                {lookingUp && index === steps.length - 1 ? (
                  <Spinner className="size-3 shrink-0" />
                ) : (
                  <CheckIcon className="size-3 shrink-0" />
                )}
                <span className="truncate">{step}</span>
              </li>
            ))}
          </ul>
        )}

        {asking ? (
          <QuestionForm questions={asking} onAnswer={onAnswer} />
        ) : content ? (
          <MarkdownView source={content} />
        ) : (
          isWaiting &&
          !lookingUp && (
            <p className="flex items-center gap-2 text-small text-ink-faint">
              <Spinner className="size-3.5" />
              Thinking…
            </p>
          )
        )}
        {isWaiting && <SlowHint />}

        {draft && (
          <DraftCard
            draft={draft}
            writing={status === 'streaming'}
            insertLabel={insertLabel}
            onUse={handleDraft}
          />
        )}
        {writing?.edits && (
          <p className="text-small text-ink-muted">
            Writing in your document… You can accept or reject it once it is complete.
          </p>
        )}

        {roadmap && <RoadmapOutline roadmap={roadmap} />}

        {edits && documentId && (
          <EditsCard
            edits={edits}
            addLabel={message.documentType && addLabels[message.documentType]}
            earlier={message.earlier}
            onShow={showEdits}
            onDecide={(accept) => {
              // Marked first, so all of this answer's changes (and only those) are decided.
              if (showEdits()) decideInDocument(documentId, accept)
            }}
          />
        )}

        {message.details && documentId && (
          <PostDetailsCard
            workspaceId={workspaceId}
            documentId={documentId}
            details={message.details}
          />
        )}

        {message.structure && documentId && (
          <StructureCard
            workspaceId={workspaceId}
            documentId={documentId}
            structure={message.structure}
          />
        )}

        {message.references && documentId && (
          <ReferencesCard
            workspaceId={workspaceId}
            documentId={documentId}
            references={message.references}
          />
        )}

        {message.hadApply && !message.structure && !message.references && (
          <p className="text-caption text-ink-muted">
            This answer had changes to apply. Ask again to get them for the paper as it is now.
          </p>
        )}

        {message.searches && documentId && (
          <SourceSearchCard
            workspaceId={workspaceId}
            documentId={documentId}
            searches={message.searches}
          />
        )}

        {message.cutOff && (
          <p className="text-caption text-ink-muted">
            This reached its length limit, so its end is missing.
            {draft?.place === 'selection'
              ? ' It can’t replace your text: select a shorter part and ask again.'
              : ' Ask for the rest, or for something shorter.'}
          </p>
        )}
        {status === 'stopped' && <p className="text-caption text-ink-faint">Stopped.</p>}
        {status === 'error' && (
          <p role="alert" className="text-small text-coral-deep">
            {message.error}
          </p>
        )}

        {(finished || status === 'error') && (
          <div className="flex flex-wrap items-center gap-1">
            {isLast && message.canAskAuto && (
              <Button size="sm" variant="secondary" onClick={onAskAuto}>
                Ask again with Auto
              </Button>
            )}
            {/* A summary or list of tasks: to read, but it can go in too. */}
            {finished && content && !draft && actions.includes('insert') && documentId && (
              <Button
                size="sm"
                variant="secondary"
                icon={<PlusIcon className="size-3.5" />}
                onClick={() => report(insertAnswer(documentId, content), 'Inserted into the document')}
              >
                Insert
              </Button>
            )}
            {finished && roadmap && actions.includes('add_to_board') && documentId && (
              <Button
                size="sm"
                variant={added ? 'secondary' : 'primary'}
                icon={<PlusIcon className="size-3.5" />}
                onClick={() => {
                  const result = addToBoard(documentId, roadmap)
                  report(result, 'Added to the board')
                  if (result === 'done') setAdded(true)
                }}
              >
                {added ? 'Add again' : 'Add to board'}
              </Button>
            )}
            {created ? (
              <Link
                to={documentUrl(workspaceId, created.id)}
                className={buttonStyles({ variant: 'secondary', size: 'sm' })}
              >
                <DocumentIcon className="size-3.5" />
                <span className="max-w-48 truncate">Open “{created.name}”</span>
              </Link>
            ) : (
              finished &&
              result &&
              isForNewDocument &&
              canCreate && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<DocumentIcon className="size-3.5" />}
                  aria-expanded={creating}
                  onClick={() => setCreating((value) => !value)}
                >
                  Create document
                </Button>
              )
            )}
            {result && (
              <IconButton
                label="Copy"
                size="sm"
                onClick={() =>
                  void navigator.clipboard.writeText(result).then(
                    () => toast.success('Copied'),
                    () => toast.error("Couldn't copy", 'Select the text and copy it instead.'),
                  )
                }
              >
                <CopyIcon className="size-4" />
              </IconButton>
            )}
            {isLast && (
              <IconButton label="Ask again" size="sm" onClick={onRegenerate}>
                <RefreshIcon className="size-4" />
              </IconButton>
            )}
            {status === 'done' && message.runId && (
              <>
                <IconButton
                  label="Good answer"
                  size="sm"
                  aria-pressed={message.rating === 'up'}
                  className={message.rating === 'up' ? 'text-sky-deep' : undefined}
                  onClick={() => onRate('up')}
                >
                  <ThumbUpIcon className="size-4" />
                </IconButton>
                <IconButton
                  label="Bad answer"
                  size="sm"
                  aria-pressed={message.rating === 'down'}
                  className={message.rating === 'down' ? 'text-coral-deep' : undefined}
                  onClick={() => onRate('down')}
                >
                  <ThumbDownIcon className="size-4" />
                </IconButton>
              </>
            )}
            {message.model && (
              <span className="ml-1 text-caption text-ink-faint">
                Answered by {models[message.model].label}
              </span>
            )}
          </div>
        )}

        {creating && !created && finished && result && (
          <CreateDocumentForm
            workspaceId={workspaceId}
            markdown={result}
            proposedTitle={message.proposedTitle}
            onCancel={() => setCreating(false)}
            onCreated={(document) => {
              setCreated(document)
              setCreating(false)
              toast.success('Document created', document.name)
            }}
          />
        )}
      </div>
    </div>
  )
}
