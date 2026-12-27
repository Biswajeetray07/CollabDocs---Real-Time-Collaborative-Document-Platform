import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { CheckIcon, ChevronDownIcon, HomeIcon, PlusIcon } from '@/components/icons'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/cn'
import { useNavWorkspaceId } from '../last-workspace'
import { useWorkspaceIdInUrl, useWorkspaces } from '../queries'
import type { Workspace } from '../types'
import { workspaceMarkColor } from '../workspace-mark'
import { CreateWorkspaceDialog } from './create-workspace-dialog'
import { RoleTag } from './role-tag'

/**
 * The first step of the path in the top bar. Inside a workspace: its name (to its overview)
 * and ▾ to switch. Elsewhere: one button with the workspace opened last on this device, opening
 * the same menu (switch, see all, create).
 */
export function WorkspaceSwitcher() {
  const navigate = useNavigate()
  const workspaces = useWorkspaces()
  const urlWorkspaceId = useWorkspaceIdInUrl()
  const [creating, setCreating] = useState(false)

  const list = workspaces.data ?? []
  // The workspace the sidebar shows (the address, else the one used last).
  const currentId = useNavWorkspaceId()
  const current = list.find((workspace) => workspace.id === currentId) ?? null
  const inside = urlWorkspaceId !== null && current !== null

  const items = (
    <>
      {list.map((workspace) => (
        <MenuItem
          key={workspace.id}
          icon={
            workspace.id === current?.id ? (
              <CheckIcon className="size-4 text-sky-deep" />
            ) : (
              // Empty slot so every name lines up with the checked one.
              <span />
            )
          }
          onSelect={() => navigate(`/w/${workspace.id}`)}
        >
          <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
          <RoleTag role={workspace.role} />
        </MenuItem>
      ))}
      {workspaces.isError && (
        <p className="px-2.5 py-2 text-small text-coral-deep">Couldn't load workspaces.</p>
      )}
      {list.length > 0 && <MenuSeparator />}
      <MenuItem icon={<HomeIcon className="size-4" />} onSelect={() => navigate('/')}>
        All workspaces
      </MenuItem>
      <MenuItem icon={<PlusIcon className="size-4" />} onSelect={() => setCreating(true)}>
        Create workspace
      </MenuItem>
    </>
  )

  const menuProps = {
    align: 'start' as const,
    menuClassName: 'w-72 max-h-[min(24rem,70svh)] overflow-y-auto',
    header: <span className="text-caption text-ink-muted">Switch workspace</span>,
  }

  return (
    <>
      {inside ? (
        <div className="flex min-w-0 items-center">
          <Link
            to={`/w/${current.id}`}
            title={`${current.name}: overview`}
            className="flex min-w-0 items-center gap-2 rounded-field py-1 pr-1 pl-1 transition-colors hover:bg-ink-strong/6"
          >
            <WorkspaceMark workspace={current} />
            <span className="max-w-48 truncate text-ui font-semibold text-ink-strong">
              {current.name}
            </span>
          </Link>
          <Menu
            {...menuProps}
            label="Switch workspace"
            triggerClassName="flex size-7 items-center justify-center rounded-field text-ink-faint transition-colors hover:bg-ink-strong/6 hover:text-ink-strong"
            trigger={<ChevronDownIcon className="size-4" />}
          >
            {items}
          </Menu>
        </div>
      ) : (
        <Menu
          {...menuProps}
          label={current ? `Workspace: ${current.name}. Switch workspace` : 'Choose a workspace'}
          triggerClassName="flex max-w-64 items-center gap-2 rounded-field py-1 pr-1.5 pl-1 transition-colors hover:bg-ink-strong/6"
          trigger={
            <>
              {current && <WorkspaceMark workspace={current} />}
              <span
                className={
                  current
                    ? 'truncate text-ui font-semibold text-ink-strong'
                    : 'truncate text-ui text-ink-muted'
                }
              >
                {current
                  ? current.name
                  : workspaces.isPending
                    ? 'Loading…'
                    : list.length === 0
                      ? 'No workspace yet'
                      : 'Choose a workspace'}
              </span>
              {workspaces.isPending ? (
                <Spinner className="size-4 text-ink-faint" />
              ) : (
                <ChevronDownIcon className="size-4 shrink-0 text-ink-faint" />
              )}
            </>
          }
        >
          {items}
        </Menu>
      )}

      <CreateWorkspaceDialog open={creating} onClose={() => setCreating(false)} />
    </>
  )
}

/** A small square with the workspace's first letter. */
function WorkspaceMark({ workspace }: { workspace: Workspace }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-chip font-display text-caption font-bold uppercase',
        workspaceMarkColor(workspace.id),
      )}
    >
      {workspace.name.trim().charAt(0) || '?'}
    </span>
  )
}
