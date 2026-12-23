import { useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { Notice } from '@/components/ui/notice'
import { Spinner } from '@/components/ui/spinner'
import { Tag } from '@/components/ui/tag'
import {
  ClosedNotice,
  PresenceAvatars,
  SaveStatus,
} from '@/features/editor/components/collab-status'
import { LeaveGuard } from '@/features/editor/components/leave-guard'
import { useCollabSession } from '@/features/editor/use-collab-session'
import { BoardPresence } from '../board-presence'
import { RoadmapStore } from '../roadmap-store'
import { RoadmapFrame } from './roadmap-frame'
import StaticRoadmap from './static-roadmap'

/**
 * The live, shared board of one roadmap (loaded lazily by the document page; mount it with
 * key={documentId}). Saving is automatic, like in the text editor.
 */
export default function RoadmapBoard({
  workspaceId,
  documentId,
}: {
  workspaceId: string
  documentId: string
}) {
  const { session, snapshot } = useCollabSession(workspaceId, documentId)
  const { phase, canEdit, status, doc, awareness, generation, people } = snapshot

  if (phase.kind === 'closed') return <ClosedNotice reason={phase.reason} />

  if (phase.kind === 'joining') {
    return (
      <div className="flex min-h-[50svh] items-center justify-center gap-2 rounded-panel bg-canvas text-small text-ink-faint shadow-sheet">
        <Spinner label="Opening the roadmap" />
        Opening the roadmap…
      </div>
    )
  }

  if (phase.kind === 'awaiting-seed') {
    return (
      <div className="flex flex-col gap-3">
        <Notice tone="info">
          Someone is preparing this roadmap for live editing. It opens for editing in a moment.
        </Notice>
        <StaticRoadmap content={phase.content} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <LeaveGuard snapshot={snapshot} />
      {phase.kind === 'failed' && <Notice tone="error">{phase.message}</Notice>}
      <LiveBoard
        key={generation}
        documentId={documentId}
        doc={doc}
        awareness={awareness}
        editable={canEdit && phase.kind === 'ready'}
        seed={phase.kind === 'seeding' ? phase.content : undefined}
        onSeeded={() => session.markSeeded()}
      >
        {!canEdit && <Tag tone="grey">View only</Tag>}
        <PresenceAvatars people={people} />
        {phase.kind !== 'failed' && <SaveStatus status={status} />}
      </LiveBoard>
    </div>
  )
}

interface LiveBoardProps {
  documentId: string
  doc: Y.Doc
  awareness: Awareness
  editable: boolean
  /** Stored content this client must load into the empty live document. */
  seed: unknown
  onSeeded: () => void
  children: ReactNode
}

function LiveBoard({
  documentId,
  doc,
  awareness,
  editable,
  seed,
  onSeeded,
  children,
}: LiveBoardProps) {
  // Mounted per Yjs document (key={generation}), so these never need to change.
  const [store] = useState(() => new RoadmapStore(doc))
  const [presence] = useState(() => new BoardPresence(awareness))
  const { board, canUndo, canRedo } = useSyncExternalStore(store.subscribe, store.getSnapshot)

  const seeded = useEffectEvent(onSeeded)
  useEffect(() => {
    if (seed === undefined) return
    store.seed(seed)
    seeded()
  }, [store, seed])

  return (
    <RoadmapFrame
      documentId={documentId}
      board={board}
      store={editable ? store : null}
      presence={presence}
      canUndo={canUndo}
      canRedo={canRedo}
    >
      {children}
    </RoadmapFrame>
  )
}
