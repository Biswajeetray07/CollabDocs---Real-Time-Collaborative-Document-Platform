import { useState } from 'react'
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
import { insertAnswer, replaceSelection, type EditResult } from '../editor-bridge'
import type { AssistantMessage, Rating } from '../types'
import { CreateDocumentForm } from './create-document-form'
import { MarkdownView } from './markdown-view'

const editProblems: Record<Exclude<EditResult, 'done'>, [string, string]> = {
  closed: ['Open the document first', 'The answer goes into the document it was asked about.'],
  'read-only': ["You can't edit this document", 'Copy the answer instead.'],
  changed: ['The selected text has changed', 'Select it again and ask once more.'],
}

interface AssistantMessageViewProps {
  message: AssistantMessage
  workspaceId: string
  /** The latest answer: it can be asked again. */
  isLast: boolean
  onRegenerate: () => void
  onRate: (rating: Rating) => void
}

export function AssistantMessageView({
  message,
  workspaceId,
  isLast,
  onRegenerate,
  onRate,
}: AssistantMessageViewProps) {
  const toast = useToast()
  // Viewers of the workspace cannot create documents.
  const canCreate = useOptionalDocumentActions()?.canEdit ?? false
  const [creating, setCreating] = useState(false)
  // The document made from this answer: linked instead of offering to create another.
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null)

  if (message.role === 'user') {
    return (
      <div className="flex flex-col items-end gap-1">
        {message.quote && (
          <p className="line-clamp-2 max-w-[85%] border-r-2 border-sky pr-2 text-right text-caption text-ink-muted">
            {message.quote}
          </p>
        )}
        <p className="max-w-[85%] rounded-card bg-sky-wash px-3 py-2 text-small whitespace-pre-wrap text-ink-strong">
          {message.content}
        </p>
      </div>
    )
  }

  const { content, steps, status, actions, documentId, replaceTarget } = message
  const finished = status === 'done' || status === 'stopped'
  // Still looking things up: the latest step is the one in progress.
  const lookingUp = status === 'streaming' && !content && steps.length > 0

  function report(result: EditResult, success: string) {
    if (result === 'done') toast.success(success)
    else toast.error(...editProblems[result])
  }

  return (
    <div className="flex gap-2.5">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-sky-wash text-sky-deep">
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

        {content ? (
          <MarkdownView source={content} />
        ) : (
          status === 'streaming' &&
          !lookingUp && (
            <p className="flex items-center gap-2 text-small text-ink-faint">
              <Spinner className="size-3.5" />
              Thinking…
            </p>
          )
        )}

        {status === 'stopped' && <p className="text-caption text-ink-faint">Stopped.</p>}
        {status === 'error' && (
          <p role="alert" className="text-small text-coral-deep">
            {message.error}
          </p>
        )}

        {(finished || status === 'error') && (
          <div className="flex flex-wrap items-center gap-1">
            {finished && content && actions.includes('replace') && replaceTarget && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => report(replaceSelection(replaceTarget, content), 'Selection replaced')}
              >
                Replace selection
              </Button>
            )}
            {finished && content && actions.includes('insert') && documentId && (
              <Button
                size="sm"
                variant="secondary"
                icon={<PlusIcon className="size-3.5" />}
                onClick={() => report(insertAnswer(documentId, content), 'Inserted into the document')}
              >
                Insert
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
              content &&
              actions.includes('create_document') &&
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
            {content && (
              <IconButton
                label="Copy"
                size="sm"
                onClick={() =>
                  void navigator.clipboard.writeText(content).then(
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
          </div>
        )}

        {creating && !created && finished && content && (
          <CreateDocumentForm
            workspaceId={workspaceId}
            markdown={content}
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
