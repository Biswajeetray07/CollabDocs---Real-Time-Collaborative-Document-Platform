import { lazy, Suspense, useState } from 'react'
import { usePanels } from '@/components/layout/panels'
import { useLiveChat } from '../live-chat'

/** Downloaded the first time the chat opens. */
const ChatPanel = lazy(() => import('./chat-panel'))

/**
 * Mounted by the workspace layout on every workspace page: keeps the tab in the workspace's
 * chat room (so the unread count stays current) and shows the chat in the side panel. Once
 * opened it stays mounted while another panel is in front, so a half-written message, the
 * scroll position and replies on their way are kept.
 */
export function WorkspaceChat({ workspaceId }: { workspaceId: string }) {
  useLiveChat(workspaceId)
  const { panel, openPanel } = usePanels()
  const active = panel === 'chat'

  // The workspace whose chat has been opened (another workspace starts closed).
  const [openedIn, setOpenedIn] = useState<string | null>(active ? workspaceId : null)
  if (active && openedIn !== workspaceId) setOpenedIn(workspaceId)

  if (openedIn !== workspaceId) return null
  return (
    <Suspense fallback={null}>
      {/* Keyed: another workspace starts with a fresh panel. */}
      <ChatPanel
        key={workspaceId}
        workspaceId={workspaceId}
        active={active}
        onClose={() => openPanel(null)}
      />
    </Suspense>
  )
}
