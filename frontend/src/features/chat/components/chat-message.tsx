import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { DocumentIcon, ReplyIcon, TrashIcon } from '@/components/icons'
import { Avatar } from '@/components/ui/avatar'
import { cn } from '@/lib/cn'
import { formatDateTime, formatTime } from '@/lib/format'
import { senderName } from '../labels'
import type { ChatMessage } from '../types'

interface ChatMessageRowProps {
  workspaceId: string
  message: ChatMessage
  /** First of a run of messages from the same person: shows who and when. */
  startsGroup: boolean
  onReply?: () => void
  onDelete?: () => void
}

/** One message in the chat. */
export function ChatMessageRow({
  workspaceId,
  message,
  startsGroup,
  onReply,
  onDelete,
}: ChatMessageRowProps) {
  const name = senderName(message.sender)

  return (
    <MessageFrame
      avatar={
        startsGroup && (
          <Avatar id={message.sender?.id ?? message.id} name={message.sender?.name ?? null} size="sm" />
        )
      }
      header={
        startsGroup && (
          <span className="flex items-baseline gap-2">
            <span className="truncate text-small font-semibold text-ink-strong">{name}</span>
            <time
              dateTime={message.createdAt}
              title={formatDateTime(message.createdAt)}
              className="shrink-0 font-mono text-micro text-ink-faint"
            >
              {formatTime(message.createdAt)}
            </time>
          </span>
        )
      }
      actions={
        (onReply || onDelete) && (
          <>
            {onReply && (
              <ActionButton label={`Reply to ${name}`} onClick={onReply}>
                <ReplyIcon className="size-3.5" />
              </ActionButton>
            )}
            {onDelete && (
              <ActionButton label="Delete message" onClick={onDelete} danger>
                <TrashIcon className="size-3.5" />
              </ActionButton>
            )}
          </>
        )
      }
    >
      {message.isDeleted ? (
        <p className="text-small text-ink-faint italic">This message was deleted</p>
      ) : (
        <>
          {message.replyTo && (
            <div className="mb-1 border-l-2 border-line pl-2 text-caption text-ink-muted">
              <span className="font-medium">{senderName(message.replyTo.sender)}</span>
              <p className={cn('line-clamp-2', message.replyTo.isDeleted && 'italic')}>
                {message.replyTo.isDeleted ? 'This message was deleted' : message.replyTo.content}
              </p>
            </div>
          )}
          <p className="text-small wrap-break-word whitespace-pre-wrap text-ink">{message.content}</p>
          {message.document && (
            <Link
              to={`/w/${workspaceId}/d/${message.document.id}`}
              className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-chip bg-surface-soft px-2 py-1 text-caption font-medium text-ink ring-1 ring-line-soft ring-inset transition-colors hover:text-ink-strong hover:ring-line"
            >
              <DocumentIcon className="size-3.5 shrink-0 text-ink-muted" />
              <span className="truncate">{message.document.name}</span>
            </Link>
          )}
        </>
      )}
    </MessageFrame>
  )
}

/** The layout every message shares: avatar column, then the text with its actions on hover. */
export function MessageFrame({
  avatar,
  header,
  actions,
  className,
  children,
}: {
  avatar?: ReactNode
  header?: ReactNode
  actions?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        'group relative flex gap-2.5 rounded-field px-2 py-1 hover:bg-surface-soft/60',
        className,
      )}
    >
      <div className="w-6 shrink-0">{avatar}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {header}
        {children}
      </div>
      {actions && (
        // Shown on hover or keyboard focus with a mouse; always on touch screens.
        <div className="absolute top-0.5 right-1 flex gap-0.5 rounded-field bg-canvas p-0.5 shadow-button ring-1 ring-line-soft ring-inset pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100">
          {actions}
        </div>
      )}
    </div>
  )
}

function ActionButton({
  label,
  onClick,
  danger = false,
  children,
}: {
  label: string
  onClick: () => void
  danger?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'inline-flex size-6 items-center justify-center rounded-chip transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky',
        danger
          ? 'text-ink-muted hover:bg-coral-wash hover:text-coral-deep'
          : 'text-ink-muted hover:bg-surface-soft hover:text-ink-strong',
      )}
    >
      {children}
    </button>
  )
}
