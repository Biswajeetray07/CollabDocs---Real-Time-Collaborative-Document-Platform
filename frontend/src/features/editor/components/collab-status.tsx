import { CheckIcon } from '@/components/icons'
import { Notice } from '@/components/ui/notice'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/cn'
import type { ClosedReason, SyncStatus } from '../collab-session'
import { initialsOf, type Person } from '../presence'

/*
 * What every live document shows about its session, whatever its type: who is here, whether
 * your changes are saved, and why it closed.
 */

/** Who else has the document open; at most a few avatars, then "+N". */
const MAX_AVATARS = 4

export function PresenceAvatars({ people }: { people: Person[] }) {
  if (people.length === 0) {
    return <span className="text-caption text-ink-faint">Only you</span>
  }
  const shown = people.slice(0, MAX_AVATARS)
  const hidden = people.slice(MAX_AVATARS)
  const names = people.map((person) => person.name).join(', ')

  return (
    <div className="flex items-center" role="group" aria-label={`Also here: ${names}`}>
      {shown.map((person) => (
        <span
          key={person.id}
          title={person.name}
          style={{ backgroundColor: person.color }}
          className="-ml-1.5 inline-flex size-7 items-center justify-center rounded-full font-semibold text-micro text-white ring-2 ring-canvas select-none first:ml-0"
        >
          {initialsOf(person.name)}
        </span>
      ))}
      {hidden.length > 0 && (
        <span
          title={hidden.map((person) => person.name).join(', ')}
          className="-ml-1.5 inline-flex h-7 min-w-7 items-center justify-center rounded-full bg-grey-wash px-1.5 text-micro font-medium text-grey-deep ring-2 ring-canvas"
        >
          +{hidden.length}
        </span>
      )}
    </div>
  )
}

const statusText: Record<SyncStatus, string> = {
  connecting: 'Connecting…',
  offline: 'Offline. Changes sync when you reconnect',
  saving: 'Saving…',
  saved: 'Saved',
}

export function SaveStatus({ status }: { status: SyncStatus }) {
  return (
    <p
      role="status"
      className={cn(
        'flex items-center gap-1 text-caption',
        status === 'offline' ? 'font-medium text-amber-deep' : 'text-ink-faint',
      )}
    >
      {(status === 'saving' || status === 'connecting') && <Spinner className="size-3" />}
      {status === 'saved' && <CheckIcon className="size-3.5 text-cyan-deep" />}
      {statusText[status]}
    </p>
  )
}

const closedText: Record<ClosedReason, { title: string; body: string }> = {
  DELETED: { title: 'This document was deleted', body: 'Someone deleted it while you had it open.' },
  ACCESS_REVOKED: {
    title: 'You no longer have access',
    body: 'Your access to this workspace ended while the document was open.',
  },
  NOT_FOUND: {
    title: "This document isn't available",
    body: 'It may have been deleted, or you no longer have access to it.',
  },
}

export function ClosedNotice({ reason }: { reason: ClosedReason }) {
  const { title, body } = closedText[reason]
  return (
    <Notice tone="warning" title={title}>
      {body}
    </Notice>
  )
}
