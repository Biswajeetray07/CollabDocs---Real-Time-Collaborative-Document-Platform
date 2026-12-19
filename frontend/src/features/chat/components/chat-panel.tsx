import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMatch } from 'react-router'
import { ChatIcon } from '@/components/icons'
import { SidePanel } from '@/components/layout/side-panel'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { useCurrentUser } from '@/features/auth/session'
import { useCurrentWorkspace } from '@/features/workspaces/queries'
import { getErrorMessage } from '@/lib/api/api-error'
import { formatDate, isSameDay } from '@/lib/format'
import { useNow } from '@/lib/use-now'
import { usePageVisible } from '@/lib/use-page-visible'
import { useDeleteMessage, useMarkChatRead, useSendMessage } from '../hooks'
import { useChatMessages, useChatUnread } from '../queries'
import type { ChatMessage, SendMessageInput } from '../types'
import { ChatComposer } from './chat-composer'
import { ChatMessageRow, MessageFrame } from './chat-message'

/** Messages from one person within this gap are shown as one run. */
const GROUP_GAP_MS = 5 * 60_000
/** Counts as "at the bottom" within this distance. */
const BOTTOM_SLACK_PX = 48
/** Earlier messages load when scrolled this close to the top. */
const LOAD_EARLIER_PX = 120
/** Wait before marking read, so scrolling past does not send a request each time. */
const MARK_READ_DELAY_MS = 600

/** A message on its way to the server, or one that failed to get there. */
interface PendingMessage {
  key: string
  input: SendMessageInput
  error: string | null
}

interface ChatPanelProps {
  workspaceId: string
  /** In front; false while another panel is (it stays mounted, hidden). */
  active: boolean
  onClose: () => void
}

/** The workspace chat, in the shell's side panel. */
export default function ChatPanel({ workspaceId, active, onClose }: ChatPanelProps) {
  const me = useCurrentUser()
  const workspace = useCurrentWorkspace()
  const canModerate = workspace.role === 'OWNER' || workspace.role === 'ADMIN'
  const documentId = useMatch('/w/:workspaceId/d/:documentId')?.params.documentId ?? null

  const query = useChatMessages(workspaceId)
  const unread = useChatUnread(workspaceId).data ?? 0
  const send = useSendMessage(workspaceId)
  const remove = useDeleteMessage(workspaceId)
  const { mutate: markRead } = useMarkChatRead(workspaceId)
  const visible = usePageVisible()

  const [pending, setPending] = useState<PendingMessage[]>([])
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [deleting, setDeleting] = useState<ChatMessage | null>(null)
  const [atBottom, setAtBottom] = useState(true)
  const [seenNewestId, setSeenNewestId] = useState<string | null>(null)

  const listRef = useRef<HTMLDivElement>(null)
  const atBottomRef = useRef(true)
  const fromBottomRef = useRef(0)
  const scrollTopRef = useRef(0)
  const renderedRef = useRef<{ newestKey?: string; oldestId?: string }>({})

  // Oldest first, as they are read (the server pages newest first).
  const messages = useMemo(
    () => (query.data?.pages ?? []).flatMap((page) => page.messages).reverse(),
    [query.data],
  )
  const oldestId = messages[0]?.id
  const newest = messages.at(-1)
  const newestKey = pending.at(-1)?.key ?? newest?.id
  const lastIsMine = pending.length > 0 || newest?.sender?.id === me.id

  // Keep the view where the reader expects it: at the bottom for the first page, a new message
  // of theirs, or while they were already at the bottom; in place when older ones load above.
  useLayoutEffect(() => {
    const list = listRef.current
    const before = renderedRef.current
    renderedRef.current = { newestKey, oldestId }
    if (!list || newestKey === undefined) return

    if (before.newestKey === undefined) {
      list.scrollTop = list.scrollHeight
    } else if (oldestId !== before.oldestId && newestKey === before.newestKey) {
      list.scrollTop = list.scrollHeight - fromBottomRef.current
    } else if (newestKey !== before.newestKey && (atBottomRef.current || lastIsMine)) {
      list.scrollTop = list.scrollHeight
    }
  }, [newestKey, oldestId, lastIsMine])

  // Hidden, the list has no size (and loses its scroll position): back in front, it returns to
  // where the reader was, or to the bottom (with anything new) if they were there.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!active || !list) return
    list.scrollTop = atBottomRef.current ? list.scrollHeight : scrollTopRef.current
  }, [active])

  function handleScroll() {
    const list = listRef.current
    if (!list || !active) return
    scrollTopRef.current = list.scrollTop
    fromBottomRef.current = list.scrollHeight - list.scrollTop
    const bottom = fromBottomRef.current - list.clientHeight <= BOTTOM_SLACK_PX
    atBottomRef.current = bottom
    setAtBottom(bottom)
    if (bottom && newest) setSeenNewestId(newest.id)
    if (list.scrollTop < LOAD_EARLIER_PX && query.hasNextPage && !query.isFetchingNextPage) {
      void query.fetchNextPage()
    }
  }

  // Read while it is on screen: at the bottom of the chat in front, in the visible tab. Up to
  // the newest message that still exists (the server refuses a deleted one).
  const lastReadable = useMemo(() => messages.findLast((m) => !m.isDeleted)?.id, [messages])
  useEffect(() => {
    if (!lastReadable || unread === 0 || !atBottom || !visible || !active) return
    const timer = setTimeout(() => markRead(lastReadable), MARK_READ_DELAY_MS)
    return () => clearTimeout(timer)
  }, [lastReadable, unread, atBottom, visible, active, markRead])

  function sendMessage(input: SendMessageInput, key: string = crypto.randomUUID()) {
    setPending((list) => [
      ...list.filter((item) => item.key !== key),
      { key, input, error: null },
    ])
    send.mutate(input, {
      onSuccess: () => setPending((list) => list.filter((item) => item.key !== key)),
      onError: (error) =>
        setPending((list) =>
          list.map((item) =>
            item.key === key ? { ...item, error: getErrorMessage(error) } : item,
          ),
        ),
    })
  }

  function confirmDelete() {
    if (!deleting) return
    remove.mutate(deleting.id, {
      onSuccess: () => {
        setDeleting(null)
        if (replyTo?.id === deleting.id) setReplyTo(null)
      },
    })
  }

  const showNewPill = !atBottom && newest !== undefined && newest.id !== seenNewestId &&
    newest.sender?.id !== me.id

  let body: ReactNode
  if (query.isPending) {
    body = (
      <div className="flex flex-1 items-center justify-center text-ink-faint">
        <Spinner className="size-5" label="Loading the chat" />
      </div>
    )
  } else if (query.isError && messages.length === 0) {
    body = (
      <QueryError
        className="p-4"
        what="the chat"
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    )
  } else {
    body = (
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={listRef}
          onScroll={handleScroll}
          role="log"
          aria-label="Messages"
          aria-live="polite"
          className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-3 [overflow-anchor:none]"
        >
          {query.hasNextPage ? (
            <div className="flex justify-center pb-2">
              <Button
                variant="ghost"
                size="sm"
                loading={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                Load earlier messages
              </Button>
            </div>
          ) : messages.length > 0 ? (
            <p className="pb-3 text-center text-caption text-ink-faint">
              The start of the {workspace.name} chat
            </p>
          ) : null}

          {messages.length === 0 && pending.length === 0 && (
            <div className="m-auto flex max-w-60 flex-col items-center gap-1 text-center">
              <ChatIcon className="mb-1 size-6 text-ink-faint" />
              <p className="text-ui font-medium text-ink-strong">No messages yet</p>
              <p className="text-small text-ink-muted">
                Everyone in {workspace.name} sees what's written here.
              </p>
            </div>
          )}

          {messages.map((message, index) => {
            const previous = messages[index - 1]
            const newDay = !previous || !isSameDay(previous.createdAt, message.createdAt)
            const mine = message.sender !== null && message.sender.id === me.id
            const live = !message.isDeleted
            return (
              <div key={message.id}>
                {newDay && <DaySeparator iso={message.createdAt} />}
                <ChatMessageRow
                  workspaceId={workspaceId}
                  message={message}
                  startsGroup={newDay || startsGroup(previous, message)}
                  // Replying to your own message is not allowed (backend rule).
                  onReply={live && !mine ? () => setReplyTo(message) : undefined}
                  onDelete={live && (mine || canModerate) ? () => setDeleting(message) : undefined}
                />
              </div>
            )
          })}

          {pending.map((item, index) => (
            <PendingRow
              key={item.key}
              name={me.name}
              userId={me.id}
              item={item}
              startsGroup={index === 0 && !lastWasMine(newest, me.id)}
              onRetry={() => sendMessage(item.input, item.key)}
              onDiscard={() => setPending((list) => list.filter((p) => p.key !== item.key))}
            />
          ))}
        </div>

        {showNewPill && (
          <button
            type="button"
            onClick={() => {
              const list = listRef.current
              if (list) list.scrollTop = list.scrollHeight
            }}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 animate-fade-in rounded-full bg-ink-strong px-3 py-1.5 text-caption font-semibold text-canvas shadow-popover"
          >
            New messages ↓
          </button>
        )}
      </div>
    )
  }

  return (
    <SidePanel
      title="Team chat"
      icon={<ChatIcon className="size-5" />}
      active={active}
      onClose={onClose}
    >
      {body}
      <ChatComposer
        workspaceId={workspaceId}
        documentId={documentId}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onSend={(input) => sendMessage(input)}
      />
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => {
          setDeleting(null)
          remove.reset()
        }}
        onConfirm={confirmDelete}
        title="Delete this message?"
        description="Everyone will see “This message was deleted” in its place. This can't be undone."
        confirmLabel="Delete"
        tone="danger"
        pending={remove.isPending}
        error={remove.isError ? getErrorMessage(remove.error) : null}
      />
    </SidePanel>
  )
}

function startsGroup(previous: ChatMessage | undefined, message: ChatMessage): boolean {
  if (!previous || previous.sender === null || message.sender === null) return true
  if (previous.sender.id !== message.sender.id) return true
  return Date.parse(message.createdAt) - Date.parse(previous.createdAt) > GROUP_GAP_MS
}

function lastWasMine(newest: ChatMessage | undefined, meId: string): boolean {
  return newest?.sender?.id === meId
}

/** "Today", "Yesterday" or the date, between days. */
function DaySeparator({ iso }: { iso: string }) {
  const now = useNow()
  const label = isSameDay(iso, now)
    ? 'Today'
    : isSameDay(iso, now - 24 * 60 * 60_000)
      ? 'Yesterday'
      : formatDate(iso)

  return (
    <div className="flex items-center gap-3 px-2 py-3" role="separator" aria-label={label}>
      <span className="h-px flex-1 bg-line-soft" />
      <span className="font-mono text-micro tracking-widest text-ink-faint uppercase">{label}</span>
      <span className="h-px flex-1 bg-line-soft" />
    </div>
  )
}

function PendingRow({
  name,
  userId,
  item,
  startsGroup,
  onRetry,
  onDiscard,
}: {
  name: string | null
  userId: string
  item: PendingMessage
  startsGroup: boolean
  onRetry: () => void
  onDiscard: () => void
}) {
  return (
    <MessageFrame
      className={item.error ? undefined : 'opacity-60'}
      avatar={startsGroup && <Avatar id={userId} name={name} size="sm" />}
      header={
        startsGroup && (
          <span className="truncate text-small font-semibold text-ink-strong">{name ?? 'You'}</span>
        )
      }
    >
      <p className="text-small wrap-break-word whitespace-pre-wrap text-ink">{item.input.content}</p>
      {item.error ? (
        <p className="flex flex-wrap items-center gap-x-2 text-caption text-coral-deep">
          <span>Not sent: {item.error}</span>
          <button type="button" onClick={onRetry} className="font-semibold underline">
            Try again
          </button>
          <button type="button" onClick={onDiscard} className="text-ink-muted underline">
            Remove
          </button>
        </p>
      ) : (
        <p className="text-caption text-ink-faint">Sending…</p>
      )}
    </MessageFrame>
  )
}
