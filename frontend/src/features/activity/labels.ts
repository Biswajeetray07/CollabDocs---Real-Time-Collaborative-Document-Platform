import type { Tone } from '@/components/ui/tone'
import { documentUrl, folderUrl } from '@/features/documents/paths'
import { PANEL_PARAM, THREAD_PARAM } from '@/features/documents/panels'
import type { WorkspaceRole } from '@/features/workspaces/types'
import { roleLabels } from '@/features/workspaces/permissions'
import type { ActivityEvent, ActivityUser } from './types'

/*
 * How each activity event reads and where it leads. Worded here rather than taken from the
 * server, from the names saved with the event (a deleted document is still “Q3 plan”).
 */

export type ActivityKind = 'document' | 'folder' | 'version' | 'comment' | 'member' | 'other'

export const kindTones: Record<ActivityKind, Tone> = {
  document: 'sky',
  folder: 'amber',
  version: 'cyan',
  comment: 'coral',
  member: 'grey',
  other: 'grey',
}

export interface ActivityText {
  /** The person shown first (and on the avatar): usually who did it. */
  who: ActivityUser | null
  whoLabel: string
  /** The rest of the sentence, after the name. */
  action: string
  /** A second line: the change, or the comment's start. */
  detail: string | null
  /** The detail is someone's words (shown as a quote). */
  quoted: boolean
}

export function activityKind(type: string): ActivityKind {
  if (type.startsWith('DOCUMENT_')) return 'document'
  if (type.startsWith('FOLDER_')) return 'folder'
  if (type.startsWith('VERSION_')) return 'version'
  if (type === 'COMMENT_ADDED') return 'comment'
  if (type.startsWith('MEMBER_') || type === 'OWNERSHIP_TRANSFERRED') return 'member'
  return 'other'
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function role(value: unknown): string | null {
  return typeof value === 'string' && Object.hasOwn(roleLabels, value)
    ? roleLabels[value as WorkspaceRole]
    : null
}

const quote = (name: string | null, fallback: string) => (name ? `“${name}”` : fallback)

/** "You" for yourself, the name otherwise, "Someone" for a deleted account. */
function personLabel(user: ActivityUser | null, meId: string, capital = true): string {
  if (!user) return 'Someone'
  if (user.id === meId) return capital ? 'You' : 'you'
  return user.name?.trim() || 'A member'
}

export function describeActivity(event: ActivityEvent, meId: string): ActivityText {
  const { data } = event
  const actor = event.actor
  const subject = event.subjectUser
  const doc = quote(text(data.documentName), 'a document')
  const folder = quote(text(data.folderName), 'a folder')
  const subjectName = personLabel(subject, meId, false)

  const base = { who: actor, whoLabel: personLabel(actor, meId), detail: null, quoted: false }

  switch (event.type) {
    case 'DOCUMENT_CREATED': {
      const inFolder = text(data.folderName)
      return { ...base, action: `created ${doc}`, detail: inFolder ? `In ${inFolder}` : null }
    }
    case 'DOCUMENT_RENAMED':
      return {
        ...base,
        action: `renamed ${quote(text(data.oldName), 'a document')}`,
        detail: `Now ${quote(text(data.newName), 'renamed')}`,
      }
    case 'DOCUMENT_MOVED': {
      const to = text(data.toFolderName)
      return {
        ...base,
        action: `moved ${doc}`,
        detail: to ? `To ${to}` : data.toFolderId === null ? 'To the top level' : null,
      }
    }
    case 'DOCUMENT_DELETED':
      return { ...base, action: `deleted ${doc}` }

    case 'VERSION_SAVED': {
      const name = text(data.versionName)
      const number = count(data.versionNumber)
      return {
        ...base,
        action: `saved a version of ${doc}`,
        detail: [number !== null ? `Version ${number}` : null, name ? `“${name}”` : null]
          .filter(Boolean)
          .join(' · ') || null,
      }
    }
    case 'VERSION_RESTORED': {
      const from = count(data.restoredFromVersion)
      return {
        ...base,
        action: `restored ${doc}`,
        detail: from !== null ? `Back to version ${from}` : null,
      }
    }
    case 'VERSION_DELETED': {
      const number = count(data.versionNumber)
      const name = text(data.versionName)
      return {
        ...base,
        action: `deleted a saved version of ${doc}`,
        detail: [number !== null ? `Version ${number}` : null, name ? `“${name}”` : null]
          .filter(Boolean)
          .join(' · ') || null,
      }
    }

    case 'FOLDER_CREATED':
      return { ...base, action: `created the folder ${folder}` }
    case 'FOLDER_RENAMED':
      return {
        ...base,
        action: `renamed the folder ${quote(text(data.oldName), 'a folder')}`,
        detail: `Now ${quote(text(data.newName), 'renamed')}`,
      }
    case 'FOLDER_MOVED':
      return {
        ...base,
        action: `moved the folder ${folder}`,
        detail: data.toParentFolderId === null ? 'To the top level' : null,
      }
    case 'FOLDER_DELETED': {
      const documents = count(data.documentCount) ?? 0
      return {
        ...base,
        action: `deleted the folder ${folder}`,
        detail:
          documents > 0
            ? `With the ${documents} document${documents === 1 ? '' : 's'} in it`
            : null,
      }
    }

    // The member is the subject of these; for joining and leaving they are also the actor.
    case 'MEMBER_JOINED':
      return {
        ...base,
        who: subject ?? actor,
        whoLabel: personLabel(subject ?? actor, meId),
        action: 'joined the workspace',
        detail: role(data.role) ? `As ${role(data.role)}` : null,
      }
    case 'MEMBER_LEFT':
      return {
        ...base,
        who: subject ?? actor,
        whoLabel: personLabel(subject ?? actor, meId),
        action: 'left the workspace',
      }
    case 'MEMBER_REMOVED':
      return { ...base, action: `removed ${subjectName} from the workspace` }
    case 'MEMBER_ROLE_CHANGED': {
      const from = role(data.previousRole)
      const to = role(data.role)
      const whose = subject?.id === meId ? 'your' : `${subjectName}’s`
      return {
        ...base,
        action: `changed ${whose} role`,
        detail: from && to ? `${from} → ${to}` : to ? `Now ${to}` : null,
      }
    }
    case 'OWNERSHIP_TRANSFERRED':
      return { ...base, action: `made ${subjectName} the owner` }

    case 'COMMENT_ADDED': {
      const threadId = text(data.threadId)
      const isReply = threadId !== null && threadId !== text(data.commentId)
      return {
        ...base,
        action: `${isReply ? 'replied in' : 'commented on'} ${doc}`,
        detail: text(data.excerpt),
        quoted: true,
      }
    }

    default:
      return { ...base, action: 'made a change' }
  }
}

/**
 * Where an event leads; null when there is nowhere to go (the item was deleted since, or the
 * event is about something with no page).
 */
export function activityLink(event: ActivityEvent, workspaceId: string): string | null {
  const kind = activityKind(event.type)

  if (kind === 'member') return `/w/${workspaceId}/members`

  if (kind === 'folder') return event.folderId ? folderUrl(workspaceId, event.folderId) : null

  if (!event.documentId) return null
  const page = documentUrl(workspaceId, event.documentId)

  if (kind === 'version') return `${page}?${new URLSearchParams({ [PANEL_PARAM]: 'versions' })}`
  if (kind === 'comment') {
    const params = new URLSearchParams({ [PANEL_PARAM]: 'comments' })
    const threadId = text(event.data.threadId)
    if (threadId) params.set(THREAD_PARAM, threadId)
    return `${page}?${params}`
  }
  return page
}

const thisYearFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})
const otherYearFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' })

/**
 * "Today", "Yesterday", or the date: the headings the feed is grouped under. `today` is the
 * start of today (see useToday).
 */
export function dayLabel(iso: string, today: number): string {
  const day = new Date(iso)
  if (Number.isNaN(day.getTime())) return 'Earlier'
  const start = new Date(day)
  start.setHours(0, 0, 0, 0)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  if (start.getTime() === today) return 'Today'
  if (start.getTime() === yesterday.getTime()) return 'Yesterday'
  return day.getFullYear() === new Date(today).getFullYear()
    ? thisYearFormat.format(day)
    : otherYearFormat.format(day)
}

/** Consecutive events of the same day, in order (the feed is newest first). */
export function groupByDay<T extends { createdAt: string }>(
  items: readonly T[],
  today: number,
): Array<{ label: string; items: T[] }> {
  const groups: Array<{ label: string; items: T[] }> = []
  for (const item of items) {
    const label = dayLabel(item.createdAt, today)
    const last = groups.at(-1)
    if (last?.label === label) last.items.push(item)
    else groups.push({ label, items: [item] })
  }
  return groups
}
