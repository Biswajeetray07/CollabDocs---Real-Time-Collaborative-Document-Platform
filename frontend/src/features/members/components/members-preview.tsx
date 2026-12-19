import { Link } from 'react-router'
import { Avatar } from '@/components/ui/avatar'
import { Eyebrow } from '@/components/ui/eyebrow'
import { useMembers } from '../queries'

const SHOWN = 5

/** Overview panel: the first few members' avatars, the count, and a link to the full list. */
export function MembersPreview({
  workspaceId,
  count,
  linkLabel,
}: {
  workspaceId: string
  count: number
  /** "Manage" for owners and admins, "View all" for others. */
  linkLabel: string
}) {
  const members = useMembers(workspaceId)
  const shown = members.data?.slice(0, SHOWN) ?? []
  const total = members.data?.length ?? count
  const more = total - shown.length

  return (
    <section className="flex flex-col gap-3 rounded-card bg-surface-soft p-5">
      <div className="flex items-center justify-between gap-3">
        <Eyebrow>Members</Eyebrow>
        <Link
          to="members"
          className="rounded-chip text-small font-medium text-sky-deep underline-offset-4 hover:underline"
        >
          {linkLabel}
        </Link>
      </div>
      <div className="flex items-center gap-3">
        {shown.length > 0 && (
          <div className="flex -space-x-2">
            {shown.map((member) => (
              <Avatar
                key={member.id}
                id={member.userId}
                name={member.name}
                email={member.email}
                className="ring-2 ring-surface-soft"
              />
            ))}
            {more > 0 && (
              <span className="inline-flex size-8 items-center justify-center rounded-full bg-canvas font-mono text-micro text-ink-muted ring-2 ring-surface-soft">
                +{more}
              </span>
            )}
          </div>
        )}
        <span className="text-small text-ink-muted">
          {total} member{total === 1 ? '' : 's'}
        </span>
      </div>
    </section>
  )
}
