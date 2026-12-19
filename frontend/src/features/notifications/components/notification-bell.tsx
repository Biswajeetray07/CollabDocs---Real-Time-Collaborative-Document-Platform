import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { BellIcon, CheckIcon } from '@/components/icons'
import { Avatar } from '@/components/ui/avatar'
import { Button, IconButton } from '@/components/ui/button'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/components/ui/toast-context'
import { getErrorMessage } from '@/lib/api/api-error'
import { cn } from '@/lib/cn'
import { useUnreadCountInTitle } from '@/lib/document-title'
import { formatTimeAgo } from '@/lib/format'
import { useNow } from '@/lib/use-now'
import { useMarkAllNotificationsRead, useMarkNotificationRead } from '../hooks'
import { describeNotification, notificationLink } from '../labels'
import { useNotificationList, useUnreadNotificationCount } from '../queries'
import type { AppNotification, NotificationFilter } from '../types'

/** Above this the badge says "99+". */
const MAX_BADGE = 99

/**
 * The bell in the top bar: how many notifications are unread, and the inbox below it. The inbox
 * closes on Esc, a click outside, or when a notification is opened.
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inboxId = useId()
  const unread = useUnreadNotificationCount().data ?? 0
  useUnreadCountInTitle(unread)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <IconButton
        ref={triggerRef}
        label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? inboxId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="relative"
      >
        <BellIcon className="size-5" />
        {unread > 0 && (
          <span
            aria-hidden="true"
            className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-coral-deep px-1 font-mono text-micro leading-none font-semibold text-white ring-2 ring-canvas"
          >
            {unread > MAX_BADGE ? `${MAX_BADGE}+` : unread}
          </span>
        )}
      </IconButton>

      {open && <Inbox id={inboxId} unread={unread} onClose={() => setOpen(false)} />}
    </div>
  )
}

interface InboxProps {
  id: string
  unread: number
  onClose: () => void
}

function Inbox({ id, unread, onClose }: InboxProps) {
  const [filter, setFilter] = useState<NotificationFilter>('all')
  const panelRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const toast = useToast()
  const markRead = useMarkNotificationRead()
  const markAllRead = useMarkAllNotificationsRead()

  // Keyboard and screen reader users land in the inbox.
  useEffect(() => panelRef.current?.focus({ preventScroll: true }), [])

  function openNotification(notification: AppNotification) {
    if (notification.readAt === null) markRead.mutate(notification.id)
    const link = notificationLink(notification)
    if (!link) return
    onClose()
    void navigate(link)
  }

  return (
    <div
      ref={panelRef}
      id={id}
      role="dialog"
      aria-label="Notifications"
      tabIndex={-1}
      className={cn(
        'z-50 flex animate-fade-in flex-col overflow-hidden rounded-card bg-canvas shadow-popover ring-1 ring-line ring-inset focus:outline-none',
        // Small screens: across the window under the top bar. Larger: under the bell.
        'fixed inset-x-3 top-16 max-h-[calc(100svh-5rem)]',
        'sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:max-h-[min(36rem,calc(100svh-5rem))] sm:w-96',
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
        <h2 className="text-subheading text-ink-strong">Notifications</h2>
        <Button
          variant="ghost"
          size="sm"
          icon={<CheckIcon className="size-3.5" />}
          disabled={unread === 0}
          loading={markAllRead.isPending}
          onClick={() =>
            markAllRead.mutate(undefined, {
              onError: (error) =>
                toast.error("Couldn't mark them as read", getErrorMessage(error)),
            })
          }
        >
          Mark all as read
        </Button>
      </div>

      <div
        role="tablist"
        aria-label="Which notifications"
        className="flex shrink-0 gap-1 border-b border-line-soft px-3 py-2"
      >
        <TabButton selected={filter === 'all'} onSelect={() => setFilter('all')}>
          All
        </TabButton>
        <TabButton selected={filter === 'unread'} onSelect={() => setFilter('unread')}>
          Unread{unread > 0 && <span className="ml-1 font-mono text-ink-muted">{unread}</span>}
        </TabButton>
      </div>

      <NotificationList key={filter} filter={filter} onOpen={openNotification} />
    </div>
  )
}

function NotificationList({
  filter,
  onOpen,
}: {
  filter: NotificationFilter
  onOpen: (notification: AppNotification) => void
}) {
  const list = useNotificationList(filter, true)
  const now = useNow()
  const items = list.data?.pages.flatMap((page) => page.items) ?? []

  let body: ReactNode
  if (list.isPending) {
    body = (
      <div className="flex justify-center py-10 text-ink-faint">
        <Spinner className="size-5" label="Loading notifications" />
      </div>
    )
  } else if (list.isError && items.length === 0) {
    body = (
      <QueryError
        className="p-4"
        what="your notifications"
        error={list.error}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    )
  } else if (items.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-1 px-6 py-10 text-center">
        <p className="text-ui font-medium text-ink-strong">
          {filter === 'unread' ? "You're all caught up" : 'No notifications yet'}
        </p>
        <p className="text-small text-ink-muted">
          {filter === 'unread'
            ? 'Nothing new since you last looked.'
            : 'Replies to your comments, shared documents and invitations show up here.'}
        </p>
      </div>
    )
  } else {
    body = (
      <>
        <ul className="flex flex-col p-1.5">
          {items.map((notification) => (
            <li key={notification.id}>
              <NotificationItem notification={notification} now={now} onOpen={onOpen} />
            </li>
          ))}
        </ul>
        {list.hasNextPage && (
          <div className="flex justify-center pb-3">
            <Button
              variant="ghost"
              size="sm"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              Show older
            </Button>
          </div>
        )}
      </>
    )
  }

  return (
    <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
      {body}
    </div>
  )
}

function NotificationItem({
  notification,
  now,
  onOpen,
}: {
  notification: AppNotification
  now: number
  onOpen: (notification: AppNotification) => void
}) {
  const { summary, detail } = describeNotification(notification)
  const unread = notification.readAt === null
  const isReply = notification.eventType === 'COMMENT_REPLIED'

  return (
    <button
      type="button"
      onClick={() => onOpen(notification)}
      className={cn(
        'flex w-full items-start gap-3 rounded-field px-2.5 py-2.5 text-left transition-colors hover:bg-surface-soft focus-visible:bg-surface-soft focus-visible:outline-none',
        unread && 'bg-sky-wash/40',
      )}
    >
      <Avatar
        id={notification.actor.id ?? notification.id}
        name={notification.actor.name}
        size="sm"
        className="mt-0.5"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn('text-small', unread ? 'font-semibold text-ink-strong' : 'text-ink')}
        >
          {summary}
        </span>
        <span className={cn('line-clamp-2 text-small text-ink-muted', isReply && 'italic')}>
          {isReply ? `“${detail}”` : detail}
        </span>
        <span className="truncate font-mono text-caption text-ink-faint">
          {notification.resources.workspaceName} · {formatTimeAgo(notification.createdAt, now)}
        </span>
      </span>
      {unread && (
        <span className="mt-2 size-2 shrink-0 rounded-full bg-sky">
          <span className="sr-only">Unread</span>
        </span>
      )}
    </button>
  )
}

function TabButton({
  selected,
  onSelect,
  children,
}: {
  selected: boolean
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onSelect}
      className={cn(
        'h-8 rounded-full px-3 text-small font-semibold transition-colors',
        selected ? 'bg-surface-soft text-ink-strong' : 'text-ink-muted hover:text-ink-strong',
      )}
    >
      {children}
    </button>
  )
}
