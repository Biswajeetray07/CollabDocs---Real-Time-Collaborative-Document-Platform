import { useState } from 'react'
import { Link } from 'react-router'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { Tag } from '@/components/ui/tag'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { useCurrentUser } from '@/features/auth/session'
import { RoleTag } from '@/features/workspaces/components/role-tag'
import { cn } from '@/lib/cn'
import { useChangeDocumentAccess } from '../hooks'
import { accessLabels, accessTones, DOCUMENT_ROLES, inheritedAccess } from '../labels'
import { useMembersAccess } from '../queries'
import type { DocumentRole, MemberAccess, MyDocumentAccess } from '../types'

interface ShareDialogProps {
  open: boolean
  onClose: () => void
  workspaceId: string
  documentId: string
  documentName: string
  /** Your own access: decides what you may change here. */
  myAccess: MyDocumentAccess
}

/**
 * Who can do what with this document. Owners and admins set anyone's permission (or put them
 * back on their workspace role); editors may only let a viewer comment. People outside the
 * workspace are invited to the workspace first.
 */
export function ShareDialog({
  open,
  onClose,
  workspaceId,
  documentId,
  documentName,
  myAccess,
}: ShareDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Share “${documentName}”`}
      description={
        myAccess.canManageAccess
          ? 'Give a member a different permission on this document than their workspace role.'
          : 'As an editor you can let viewers comment. Other changes are made by owners and admins.'
      }
      size="lg"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <MemberList workspaceId={workspaceId} documentId={documentId} myAccess={myAccess} />
      <p className="text-small text-ink-muted">
        Only workspace members can be given access.{' '}
        {myAccess.canManageAccess ? (
          <>
            To add someone new,{' '}
            <Link
              to={`/w/${workspaceId}/members`}
              className="rounded-chip font-medium text-ink-strong underline decoration-sky decoration-[1.5px] underline-offset-4 hover:decoration-sky-deep"
            >
              invite them to the workspace
            </Link>
            .
          </>
        ) : (
          'An owner or admin can invite someone new.'
        )}
      </p>
    </Dialog>
  )
}

function MemberList({
  workspaceId,
  documentId,
  myAccess,
}: Omit<ShareDialogProps, 'open' | 'onClose' | 'documentName'>) {
  const members = useMembersAccess(workspaceId, documentId, myAccess.canShare)
  const change = useChangeDocumentAccess(workspaceId, documentId)
  const toast = useToast()
  const me = useCurrentUser()
  // Rows being saved (several can change at once).
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set())

  if (members.isPending) {
    return (
      <div className="flex justify-center py-8 text-ink-faint">
        <Spinner className="size-5" label="Loading members" />
      </div>
    )
  }
  if (members.isError) {
    return (
      <QueryError
        what="who has access"
        error={members.error}
        onRetry={() => void members.refetch()}
        retrying={members.isFetching}
      />
    )
  }

  function apply(member: MemberAccess, role: DocumentRole | null) {
    const who = member.name ?? member.email
    setSaving((current) => new Set(current).add(member.userId))
    change
      .mutateAsync({ userId: member.userId, role })
      .then(
        () =>
          toast.success(
            role === null
              ? `${who} is back to their workspace role`
              : `${who} ${accessLabels[role].toLowerCase()}`,
          ),
        (error: unknown) => toast.error(`Couldn't change access for ${who}`, describeError(error)),
      )
      .finally(() =>
        setSaving((current) => {
          const next = new Set(current)
          next.delete(member.userId)
          return next
        }),
      )
  }

  return (
    <ul className="-mx-2 flex max-h-[50svh] flex-col overflow-y-auto">
      {members.data.map((member) => (
        <li
          key={member.userId}
          className="flex flex-wrap items-center gap-3 rounded-card px-2 py-2.5 hover:bg-surface-mist"
        >
          <Avatar id={member.userId} name={member.name} email={member.email} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="flex items-center gap-2 truncate text-ui font-medium text-ink-strong">
              <span className="truncate">{member.name ?? member.email}</span>
              {member.userId === me.id && <span className="text-ink-faint">(you)</span>}
            </span>
            <span className="flex items-center gap-2 truncate text-caption text-ink-muted">
              <span className="truncate">{member.email}</span>
              <RoleTag role={member.workspaceRole} />
            </span>
          </div>
          <div className="flex items-center gap-2">
            {saving.has(member.userId) && <Spinner className="size-3.5 text-ink-faint" />}
            <AccessControl
              member={member}
              isMe={member.userId === me.id}
              myAccess={myAccess}
              disabled={saving.has(member.userId)}
              onChange={(role) => apply(member, role)}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

interface AccessControlProps {
  member: MemberAccess
  isMe: boolean
  myAccess: MyDocumentAccess
  disabled: boolean
  onChange: (role: DocumentRole | null) => void
}

const DEFAULT = 'DEFAULT'

/** What this member can do here, and the control to change it if you may. */
function AccessControl({ member, isMe, myAccess, disabled, onChange }: AccessControlProps) {
  const fixed = member.workspaceRole === 'OWNER' || member.workspaceRole === 'ADMIN' || isMe
  const custom = member.accessSource === 'DOCUMENT'

  const label = (
    <span className="flex flex-col items-end gap-0.5">
      <Tag tone={accessTones[member.effectiveAccess]}>{accessLabels[member.effectiveAccess]}</Tag>
      {custom && <span className="text-caption text-ink-muted">Set for this document</span>}
    </span>
  )

  if (fixed) return label

  // Owners and admins: any permission, or back to the workspace role.
  if (myAccess.canManageAccess) {
    const inherited = accessLabels[inheritedAccess(member.workspaceRole)].toLowerCase()
    return (
      <select
        aria-label={`Access for ${member.name ?? member.email}`}
        value={member.documentRole ?? DEFAULT}
        disabled={disabled}
        onChange={(event) => {
          const value = event.target.value
          onChange(value === DEFAULT ? null : (value as DocumentRole))
        }}
        className={cn(
          'h-8 rounded-field bg-canvas pr-8 pl-2.5 text-small text-ink-strong ring-1 ring-inset',
          'hover:ring-line-strong focus-visible:ring-sky disabled:opacity-60',
          // Highlighted when it differs from their workspace role.
          custom ? 'ring-sky-line' : 'ring-line',
        )}
      >
        <option value={DEFAULT}>Workspace role ({inherited})</option>
        {DOCUMENT_ROLES.map((role) => (
          <option key={role} value={role}>
            {accessLabels[role]}
          </option>
        ))}
      </select>
    )
  }

  // Editors: may only raise a workspace viewer (no permission set yet) to commenter.
  if (myAccess.canShare && !custom && member.workspaceRole === 'VIEWER') {
    return (
      <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onChange('COMMENTER')}>
        Allow commenting
      </Button>
    )
  }

  return label
}
