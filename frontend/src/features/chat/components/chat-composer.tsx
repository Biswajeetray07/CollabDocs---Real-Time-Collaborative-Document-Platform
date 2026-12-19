import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { CloseIcon, DocumentIcon, SendIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/button'
import { useDocument } from '@/features/documents/queries'
import { cn } from '@/lib/cn'
import { MAX_MESSAGE_LENGTH, type ChatMessage, type SendMessageInput } from '../types'
import { senderName } from '../labels'

/** The length counter appears this close to the limit. */
const COUNTER_FROM = MAX_MESSAGE_LENGTH - 500

interface ChatComposerProps {
  workspaceId: string
  /** The document open beside the chat, which a message may point to. */
  documentId: string | null
  replyTo: ChatMessage | null
  onCancelReply: () => void
  onSend: (input: SendMessageInput) => void
}

/** Writing a message: Enter sends, Shift+Enter starts a new line. */
export function ChatComposer({
  workspaceId,
  documentId,
  replyTo,
  onCancelReply,
  onSend,
}: ChatComposerProps) {
  const [text, setText] = useState('')
  const [attach, setAttach] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const content = text.trim()
  const tooLong = content.length > MAX_MESSAGE_LENGTH

  // Choosing a message to answer moves the cursor here.
  useEffect(() => {
    if (replyTo) inputRef.current?.focus()
  }, [replyTo])

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!content || tooLong) return
    onSend({
      content,
      documentId: attach && documentId ? documentId : undefined,
      replyToMessageId: replyTo?.id,
    })
    setText('')
    setAttach(false)
    onCancelReply()
    inputRef.current?.focus()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Not while an input method is composing (e.g. Japanese, Chinese).
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    } else if (event.key === 'Escape' && replyTo) {
      event.stopPropagation()
      onCancelReply()
    }
  }

  return (
    <form onSubmit={submit} className="flex shrink-0 flex-col gap-2 border-t border-line-soft p-3">
      {replyTo && (
        <div className="flex items-start gap-2 rounded-field bg-surface-soft px-2.5 py-1.5">
          <div className="min-w-0 flex-1 border-l-2 border-sky pl-2 text-caption">
            <span className="font-medium text-ink-strong">
              Replying to {senderName(replyTo.sender)}
            </span>
            <p className="truncate text-ink-muted">{replyTo.content}</p>
          </div>
          <IconButton label="Cancel the reply" size="sm" onClick={onCancelReply}>
            <CloseIcon className="size-3.5" />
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
          aria-label="Message"
          placeholder="Message the workspace"
          aria-invalid={tooLong || undefined}
          className="field-sizing-content max-h-40 min-h-10 flex-1 resize-none rounded-field bg-canvas px-3 py-2 text-small text-ink ring-1 ring-line ring-inset placeholder:text-ink-faint focus:ring-2 focus:ring-sky focus:outline-none"
        />
        <IconButton
          type="submit"
          label="Send"
          variant="primary"
          disabled={!content || tooLong}
        >
          <SendIcon className="size-4" />
        </IconButton>
      </div>

      {(documentId || content.length > COUNTER_FROM) && (
        <div className="flex items-center justify-between gap-2">
          {documentId ? (
            <AttachDocument
              workspaceId={workspaceId}
              documentId={documentId}
              attached={attach}
              onToggle={() => setAttach((value) => !value)}
            />
          ) : (
            <span />
          )}
          {content.length > COUNTER_FROM && (
            <span
              className={cn(
                'shrink-0 font-mono text-micro',
                tooLong ? 'text-coral-deep' : 'text-ink-faint',
              )}
            >
              {content.length}/{MAX_MESSAGE_LENGTH}
            </span>
          )}
        </div>
      )}
    </form>
  )
}

/** "Attach <document>": the message will link to the document open beside the chat. */
function AttachDocument({
  workspaceId,
  documentId,
  attached,
  onToggle,
}: {
  workspaceId: string
  documentId: string
  attached: boolean
  onToggle: () => void
}) {
  const name = useDocument(workspaceId, documentId).data?.name
  if (!name) return <span />

  return (
    <button
      type="button"
      aria-pressed={attached}
      onClick={onToggle}
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 rounded-chip px-2 py-1 text-caption ring-1 ring-inset transition-colors',
        attached
          ? 'bg-sky-wash font-medium text-sky-deep ring-sky-line'
          : 'text-ink-muted ring-line-soft hover:text-ink-strong hover:ring-line',
      )}
    >
      <DocumentIcon className="size-3.5 shrink-0" />
      <span className="truncate">
        {attached ? `Linked: ${name}` : `Link “${name}”`}
      </span>
    </button>
  )
}
