import { useMemo } from 'react'
import { Link } from 'react-router'
import {
  CommentIcon,
  DocumentIcon,
  FolderIcon,
  HistoryIcon,
  InfoIcon,
  UsersIcon,
} from '@/components/icons'
import { Avatar } from '@/components/ui/avatar'
import { toneWash } from '@/components/ui/tone'
import { useCurrentUser } from '@/features/auth/session'
import { cn } from '@/lib/cn'
import { formatDateTime, formatTimeAgo } from '@/lib/format'
import { useMinute, useToday } from '@/lib/use-now'
import {
  activityKind,
  activityLink,
  describeActivity,
  groupByDay,
  kindTones,
  type ActivityKind,
} from '../labels'
import type { ActivityEvent } from '../types'

/** What the list sits on: the small kind badge is ringed in the same colour. */
type Surface = 'canvas' | 'soft'

interface ActivityListProps {
  events: readonly ActivityEvent[]
  workspaceId: string
  surface: Surface
}

/** The feed, grouped under Today / Yesterday / the date; newest first. */
export function ActivityList({ events, workspaceId, surface }: ActivityListProps) {
  const today = useToday()
  const meId = useCurrentUser().id
  const groups = useMemo(() => groupByDay(events, today), [events, today])

  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <section key={group.label} aria-label={group.label} className="flex flex-col gap-1">
          <h3 className="px-2 font-sans text-small font-medium tracking-normal text-ink-muted">
            {group.label}
          </h3>
          <ul className="flex flex-col">
            {group.items.map((event) => (
              <li key={event.id}>
                <ActivityItem
                  event={event}
                  workspaceId={workspaceId}
                  meId={meId}
                  surface={surface}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function ActivityItem({
  event,
  workspaceId,
  meId,
  surface,
}: {
  event: ActivityEvent
  workspaceId: string
  meId: string
  surface: Surface
}) {
  const text = describeActivity(event, meId)
  const link = activityLink(event, workspaceId)
  const kind = activityKind(event.type)
  const sentence = `${text.whoLabel} ${text.action}`

  const content = (
    <>
      <span className={cn('relative shrink-0', text.detail && 'mt-0.5')}>
        <Avatar id={text.who?.id ?? event.id} name={text.who?.name ?? null} />
        <span
          aria-hidden="true"
          className={cn(
            'absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full ring-2',
            toneWash[kindTones[kind]],
            surface === 'soft' ? 'ring-surface-soft' : 'ring-canvas',
          )}
        >
          <KindIcon kind={kind} />
        </span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-small text-ink" title={sentence}>
          <span className="font-semibold text-ink-strong">{text.whoLabel}</span> {text.action}
        </span>
        {text.detail && (
          <span
            className={cn('truncate text-small text-ink-muted', text.quoted && 'italic')}
            title={text.detail}
          >
            {text.quoted ? `“${text.detail}”` : text.detail}
          </span>
        )}
      </span>
      <TimeAgo iso={event.createdAt} className={text.detail ? 'mt-0.5' : undefined} />
    </>
  )

  // One line of text sits level with the middle of the avatar; two lines start at its top.
  const row = cn(
    'flex gap-3 rounded-field px-2 py-2',
    text.detail ? 'items-start' : 'items-center',
  )
  if (!link) return <div className={row}>{content}</div>
  return (
    <Link
      to={link}
      className={cn(
        row,
        'transition-colors focus-visible:outline-none',
        surface === 'soft'
          ? 'hover:bg-canvas focus-visible:bg-canvas'
          : 'hover:bg-surface-soft focus-visible:bg-surface-soft',
      )}
    >
      {content}
    </Link>
  )
}

/** "5m", "3h", "2d", then the date; the exact time on hover. Updates once a minute. */
function TimeAgo({ iso, className }: { iso: string; className?: string }) {
  const minute = useMinute()
  return (
    <time
      dateTime={iso}
      title={formatDateTime(iso)}
      className={cn('shrink-0 text-caption whitespace-nowrap text-ink-faint', className)}
    >
      {formatTimeAgo(iso, minute)}
    </time>
  )
}

function KindIcon({ kind }: { kind: ActivityKind }) {
  const className = 'size-2.5'
  switch (kind) {
    case 'document':
      return <DocumentIcon className={className} />
    case 'folder':
      return <FolderIcon className={className} />
    case 'version':
      return <HistoryIcon className={className} />
    case 'comment':
      return <CommentIcon className={className} />
    case 'member':
      return <UsersIcon className={className} />
    default:
      return <InfoIcon className={className} />
  }
}
