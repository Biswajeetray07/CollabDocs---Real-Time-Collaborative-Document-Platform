import { useEffect } from 'react'
import { useBlocker } from 'react-router'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import type { CollabSnapshot } from '../collab-session'

/**
 * Asks before you go to another page while changes made offline are waiting: they exist only in
 * the open document. (Closing the tab is covered by the browser's own question.)
 */
export function LeaveGuard({ snapshot }: { snapshot: CollabSnapshot }) {
  const { unsaved, status, phase } = snapshot
  const waiting = unsaved && status === 'offline' && phase.kind === 'ready'

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      waiting && currentLocation.pathname !== nextLocation.pathname,
  )

  // Back online while it was asking: the changes are on their way, so go on.
  useEffect(() => {
    if (blocker.state === 'blocked' && !waiting) blocker.proceed()
  }, [blocker, waiting])

  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      onClose={() => blocker.reset?.()}
      onConfirm={() => blocker.proceed?.()}
      title="Leave without saving?"
      description="You're offline, and your latest changes are not saved yet. If you leave now, they are lost. Stay on this page until you're back online to keep them."
      confirmLabel="Leave anyway"
      tone="danger"
    />
  )
}
