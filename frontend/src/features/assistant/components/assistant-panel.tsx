import { lazy, Suspense, useState } from 'react'
import { usePanels } from '@/components/layout/panels'

/** Downloaded the first time the assistant opens. */
const AssistantChatPanel = lazy(() => import('./assistant-chat-panel'))

/**
 * Mounted by the workspace layout: the assistant in the side panel. Once opened it stays
 * mounted while another panel is in front, so a half-written question and an answer on its way
 * are kept. The conversation itself lives per workspace for the session (chat-store.ts).
 */
export function WorkspaceAssistant({ workspaceId }: { workspaceId: string }) {
  const { panel, openPanel } = usePanels()
  const active = panel === 'assistant'

  const [openedIn, setOpenedIn] = useState<string | null>(active ? workspaceId : null)
  if (active && openedIn !== workspaceId) setOpenedIn(workspaceId)

  if (openedIn !== workspaceId) return null
  return (
    <Suspense fallback={null}>
      <AssistantChatPanel
        key={workspaceId}
        workspaceId={workspaceId}
        active={active}
        onClose={() => openPanel(null)}
      />
    </Suspense>
  )
}
