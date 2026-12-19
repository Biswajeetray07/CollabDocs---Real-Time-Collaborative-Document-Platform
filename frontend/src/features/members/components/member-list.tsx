import { useState } from 'react'
import { MoreIcon } from '@/components/icons'
import { Avatar } from '@/components/ui/avatar'
import { buttonStyles } from '@/components/ui/button-styles'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { Spinner } from '@/components/ui/spinner'
import { Tag } from '@/components/ui/tag'
import { describeError } from '@/features/auth/form-errors'
import { useCurrentUser } from '@/features/auth/session'
import { RoleTag } from '@/features/workspaces/components/role-tag'
import { roleLabels } from '@/features/workspaces/permissions'
import type { WorkspaceDetail } from '@/features/workspaces/types'
import { formatDate } from '@/lib/format'
import { useChangeMemberRole, useRemoveMember, useTransferOwnership } from '../hooks'
import { hasAnyAction, memberActions } from '../permissions'
import type { WorkspaceMember } from '../types'

type Pending = { kind: 'remove' | 'transfer'; member: WorkspaceMember } | null

/** Everyone in the workspace, with the actions your role allows on each of them. */
export function MemberList({
  workspace,
  members,
}: {
  workspace: WorkspaceDetail
  members: WorkspaceMember[]
}) {
  const user = useCurrentUser()
  const changeRole = useChangeMemberRole(workspace.id)
  const remove = useRemoveMember(workspace.id)
  const transfer = useTransferOwnership(workspace.id)
  const [confirming, setConfirming] = useState<Pending>(null)

  const changingUserId = changeRole.isPending ? changeRole.variables?.member.userId : undefined

  function closeConfirm() {
    if (!remove.isPending) remove.reset()
    if (!transfer.isPending) transfer.reset()
    setConfirming(null)
  }

  function confirm() {
    if (!confirming) return
    const mutation = confirming.kind === 'remove' ? remove : transfer
    mutation.mutate(confirming.member, { onSuccess: () => setConfirming(null) })
  }

  const target = confirming?.member
  const targetName = target ? (target.name ?? target.email) : ''

  return (
    <>
      <ul className="divide-y divide-line-soft rounded-card bg-canvas ring-1 ring-line-soft ring-inset">
        {members.map((member) => {
          const actions = memberActions(workspace.role, user.id, member)
          const isMe = member.userId === user.id
          const joined = formatDate(member.joinedAt)

          return (
            <li key={member.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              <Avatar id={member.userId} name={member.name} email={member.email} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 truncate text-ui font-medium text-ink-strong">
                  <span className="truncate">{member.name ?? member.email}</span>
                  {isMe && <Tag>You</Tag>}
                </span>
                {member.name && (
                  <span className="truncate text-caption text-ink-muted">{member.email}</span>
                )}
              </div>
              {joined && (
                <span className="hidden font-mono text-caption text-ink-faint md:inline">
                  Joined {joined}
                </span>
              )}
              <RoleTag role={member.role} />
              <div className="flex size-8 items-center justify-center">
                {changingUserId === member.userId ? (
                  <Spinner className="size-4 text-ink-faint" label="Changing role" />
                ) : (
                  hasAnyAction(actions) && (
                    <Menu
                      label={`Actions for ${member.name ?? member.email}`}
                      triggerClassName={buttonStyles({ variant: 'ghost', size: 'sm', iconOnly: true })}
                      trigger={<MoreIcon className="size-4" />}
                    >
                      {actions.assignableRoles.map((role) => (
                        <MenuItem
                          key={role}
                          disabled={changeRole.isPending}
                          onSelect={() => changeRole.mutate({ member, role })}
                        >
                          Make {roleLabels[role].toLowerCase()}
                        </MenuItem>
                      ))}
                      {actions.canMakeOwner && (
                        <MenuItem onSelect={() => setConfirming({ kind: 'transfer', member })}>
                          Make owner…
                        </MenuItem>
                      )}
                      {actions.canRemove && (
                        <>
                          <MenuSeparator />
                          <MenuItem
                            tone="danger"
                            onSelect={() => setConfirming({ kind: 'remove', member })}
                          >
                            Remove from workspace…
                          </MenuItem>
                        </>
                      )}
                    </Menu>
                  )
                )}
              </div>
            </li>
          )
        })}
      </ul>

      <ConfirmDialog
        open={confirming?.kind === 'remove'}
        onClose={closeConfirm}
        onConfirm={confirm}
        tone="danger"
        title={`Remove ${targetName}?`}
        description={`They lose access to ${workspace.name} and its documents straight away. You can invite them again later.`}
        confirmLabel="Remove"
        pending={remove.isPending}
        error={remove.error ? describeError(remove.error) : null}
      />

      <ConfirmDialog
        open={confirming?.kind === 'transfer'}
        onClose={closeConfirm}
        onConfirm={confirm}
        title={`Make ${targetName} the owner?`}
        description={`A workspace has one owner. ${targetName} becomes the owner of ${workspace.name} and you become an admin. Only the new owner can undo this.`}
        confirmLabel="Transfer ownership"
        pending={transfer.isPending}
        error={transfer.error ? describeError(transfer.error) : null}
      />
    </>
  )
}
