import { useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { usePanels } from '@/components/layout/panels'
import { Notice } from '@/components/ui/notice'
import { Spinner } from '@/components/ui/spinner'
import { Tag } from '@/components/ui/tag'
import { askAboutSelection, registerAssistantEditor } from '@/features/assistant/editor-bridge'
import { useCurrentUser } from '@/features/auth/session'
import { CommentAffordances } from '@/features/comments/components/comment-affordances'
import type { CommentUiStore } from '@/features/comments/editor/comment-ui-store'
import { commentKeys } from '@/features/comments/queries'
import { documentKeys } from '@/features/documents/queries'
import { sharingKeys } from '@/features/sharing/queries'
import { cn } from '@/lib/cn'
import { CollabSession, type ClosedReason, type SyncStatus } from '../collab-session'
import { collaborativeExtensions } from '../extensions'
import { initialsOf, type Person } from '../presence'
import { EditorToolbar } from './editor-toolbar'
import StaticDocument from './static-document'

interface DocumentEditorProps {
  workspaceId: string
  documentId: string
  /** The page's comments: highlighted in the text, and started from it if you may comment. */
  comments?: { store: CommentUiStore; canComment: boolean }
}

/**
 * The live, shared editor of one document (loaded lazily by the document page; mount it with
 * key={documentId}). Saving is automatic: the server keeps every change it confirms.
 */
export default function DocumentEditor({ workspaceId, documentId, comments }: DocumentEditorProps) {
  const currentUser = useCurrentUser()
  const [session] = useState(
    () =>
      new CollabSession(documentId, {
        id: currentUser.id,
        name: currentUser.name ?? currentUser.email.split('@')[0],
      }),
  )
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const queryClient = useQueryClient()

  const onJoined = useEffectEvent(() => {
    // Opening the document recorded a visit.
    void queryClient.invalidateQueries({ queryKey: documentKeys.recent() })
    // Comment events only arrive while joined: after a gap (reconnect), catch up.
    void queryClient.invalidateQueries({ queryKey: commentKeys.all(workspaceId, documentId) })
  })
  const onGone = useEffectEvent(() => {
    // Lets the page find out (deleted → "Document not found").
    void queryClient.invalidateQueries({ queryKey: documentKeys.document(workspaceId, documentId) })
  })

  const onAccessChanged = useEffectEvent(() => {
    // The page's buttons (rename, share...) follow your new permission.
    void queryClient.invalidateQueries({ queryKey: sharingKeys.access(workspaceId, documentId) })
  })

  useEffect(
    () =>
      session.start({
        onJoined: () => onJoined(),
        onGone: () => onGone(),
        onAccessChanged: () => onAccessChanged(),
      }),
    [session],
  )

  // Leaving with changes the server has not confirmed yet: the browser asks first.
  useEffect(() => {
    if (!snapshot.unsaved) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [snapshot.unsaved])

  const { phase, canEdit, status, doc, awareness, generation, people } = snapshot

  if (phase.kind === 'closed') return <ClosedNotice reason={phase.reason} />

  if (phase.kind === 'joining') {
    return (
      <Paper>
        <div className="flex min-h-[40svh] items-center justify-center gap-2 text-small text-ink-faint">
          <Spinner label="Opening the document" />
          Opening the document…
        </div>
      </Paper>
    )
  }

  if (phase.kind === 'awaiting-seed') {
    return (
      <div className="flex flex-col gap-3">
        <Notice tone="info">
          Someone is preparing this document for live editing. It opens for editing in a moment.
        </Notice>
        <Paper>
          <div className="pt-6">
            <StaticDocument content={phase.content} />
          </div>
        </Paper>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {phase.kind === 'failed' && <Notice tone="error">{phase.message}</Notice>}
      <LiveEditor
        key={generation}
        documentId={documentId}
        doc={doc}
        awareness={awareness}
        user={{ name: session.user.name, color: session.color }}
        people={people}
        editable={canEdit && phase.kind === 'ready'}
        canEdit={canEdit}
        live={phase.kind === 'ready'}
        status={status}
        seed={phase.kind === 'seeding' ? phase.content : undefined}
        onSeeded={() => session.markSeeded()}
        commentStore={comments?.store ?? null}
        canComment={comments?.canComment ?? false}
      />
    </div>
  )
}

interface LiveEditorProps {
  documentId: string
  doc: Y.Doc
  awareness: Awareness
  user: { name: string; color: string }
  people: Person[]
  editable: boolean
  canEdit: boolean
  /** Synced with the server (not still loading the stored content). */
  live: boolean
  status: SyncStatus
  /** Stored content this client must load into the empty live document. */
  seed: unknown
  onSeeded: () => void
  commentStore: CommentUiStore | null
  canComment: boolean
}

function LiveEditor({
  documentId,
  doc,
  awareness,
  user,
  people,
  editable,
  canEdit,
  live,
  status,
  seed,
  onSeeded,
  commentStore,
  canComment,
}: LiveEditorProps) {
  // Mounted per Yjs document (key={generation}), so the options never need to change.
  const editor = useEditor({
    // No server rendering here: the editor exists from the first render (never null).
    immediatelyRender: true,
    extensions: collaborativeExtensions({ doc, awareness, user, comments: commentStore }),
    editable,
    editorProps: { attributes: { class: 'doc-prose', 'aria-label': 'Document text' } },
  })

  useEffect(() => {
    editor.setEditable(editable)
  }, [editor, editable])

  const { openPanel } = usePanels()
  // "Ask AI" beside selected text opens the assistant on that selection.
  const askAi = () => {
    openPanel('assistant')
    askAboutSelection()
  }

  // The assistant panel reads this document and its selection, and may write answers into it.
  useEffect(
    () => registerAssistantEditor({ documentId, editor, canEdit: editable }),
    [documentId, editor, editable],
  )

  // Comments are placed on the text once it is the synced shared document.
  useEffect(() => {
    if (!commentStore) return
    commentStore.setLive(live)
    return () => commentStore.setLive(false)
  }, [commentStore, live])

  const seeded = useEffectEvent(onSeeded)
  useEffect(() => {
    if (seed === undefined) return
    // Only into an empty document: after a reconnect the content may already be here.
    if (editor.isEmpty) {
      try {
        editor.commands.setContent(seed as JSONContent)
      } catch {
        // Stored content this editor cannot read: start from an empty document.
      }
    }
    seeded()
  }, [editor, seed])

  return (
    <Paper>
      {/* The card's top strip; stays in view under the app's top bar (h-14) while you scroll. */}
      <div className="sticky top-14 z-20 -mx-6 mb-6 flex flex-wrap items-center justify-between gap-2 rounded-t-panel border-b border-line-soft bg-canvas/95 px-3 py-2 backdrop-blur sm:-mx-10 sm:px-4">
        {canEdit ? <EditorToolbar editor={editor} /> : <Tag tone="grey">View only</Tag>}
        <div className="ml-auto flex items-center gap-3">
          <PresenceAvatars people={people} />
          <SaveStatus status={status} />
        </div>
      </div>
      <EditorContent editor={editor} />
      {commentStore && live && (
        <CommentAffordances
          editor={editor}
          store={commentStore}
          canComment={canComment}
          onAskAi={askAi}
        />
      )}
    </Paper>
  )
}

/** Who else has the document open; at most a few avatars, then "+N". */
const MAX_AVATARS = 4

function PresenceAvatars({ people }: { people: Person[] }) {
  if (people.length === 0) {
    return <span className="font-mono text-caption text-ink-faint">Only you</span>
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
          className="-ml-1.5 inline-flex h-7 min-w-7 items-center justify-center rounded-full bg-grey-wash px-1.5 font-mono text-micro text-grey-deep ring-2 ring-canvas"
        >
          +{hidden.length}
        </span>
      )}
    </div>
  )
}

const statusText: Record<SyncStatus, string> = {
  connecting: 'Connecting…',
  offline: 'Offline · changes sync when you reconnect',
  saving: 'Saving…',
  saved: 'Saved',
}

function SaveStatus({ status }: { status: SyncStatus }) {
  return (
    <p
      role="status"
      className={cn(
        'flex items-center gap-1.5 font-mono text-caption',
        status === 'offline' ? 'text-amber-deep' : 'text-ink-faint',
      )}
    >
      {status === 'saving' || status === 'connecting' ? (
        <Spinner className="size-3" />
      ) : (
        <span
          aria-hidden="true"
          className={cn('size-1.5 rounded-full', status === 'offline' ? 'bg-amber' : 'bg-cyan')}
        />
      )}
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

function ClosedNotice({ reason }: { reason: ClosedReason }) {
  const { title, body } = closedText[reason]
  return (
    <Notice tone="warning" title={title}>
      {body}
    </Notice>
  )
}

/**
 * The document's page card. The text fills it; the side padding is where the comment bubbles,
 * the "+" and the selection buttons sit, clear of the text.
 */
function Paper({ children }: { children: ReactNode }) {
  return (
    // Positioned: the comment buttons are placed over it.
    // A border, not an inset ring: the toolbar's background would cover a ring at the top.
    <div className="relative min-h-[50svh] rounded-panel border border-line-soft bg-canvas px-6 pb-12 sm:px-10">
      {children}
    </div>
  )
}
