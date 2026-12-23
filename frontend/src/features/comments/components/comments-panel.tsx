import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CommentIcon } from '@/components/icons'
import { SidePanel } from '@/components/layout/side-panel'
import { Button } from '@/components/ui/button'
import { Eyebrow } from '@/components/ui/eyebrow'
import { Notice } from '@/components/ui/notice'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { useCurrentUser } from '@/features/auth/session'
import { cn } from '@/lib/cn'
import { PANEL_DOCKS, useMediaQuery } from '@/lib/use-media-query'
import { flattenResolved } from '../cache'
import { DRAFT_ID, useCommentUi, type CommentUiStore } from '../editor/comment-ui-store'
import { useAddComment } from '../hooks'
import { useOpenThreads, useResolvedThreads } from '../queries'
import type { CommentThread, DocumentComment } from '../types'
import { CommentComposer } from './comment-composer'
import { CommentThreadCard } from './comment-thread'
import { DeleteCommentDialog } from './delete-comment-dialog'
import { DraftCommentCard } from './draft-comment-card'

type Tab = 'open' | 'resolved'

interface CommentsPanelProps {
  workspaceId: string
  documentId: string
  /** Shared with the editor: highlights, the comment being written, the one being read. */
  store: CommentUiStore
  /** Your permission allows commenting (false while it is still loading). */
  canComment: boolean
  /** You are a workspace owner or admin: you may delete anyone's comments. */
  canDeleteAny: boolean
  /** In front; false while another panel is (it stays mounted, hidden). */
  active: boolean
  onClose: () => void
}

/**
 * Every conversation on the document, in the shell's side panel (beside the page on large
 * screens, sliding over it on smaller ones).
 */
export function CommentsPanel({
  workspaceId,
  documentId,
  store,
  canComment,
  canDeleteAny,
  active,
  onClose,
}: CommentsPanelProps) {
  const [tab, setTab] = useState<Tab>('open')
  const [deleting, setDeleting] = useState<DocumentComment | null>(null)
  const meId = useCurrentUser().id
  const docked = useMediaQuery(PANEL_DOCKS)
  const activeId = useCommentUi(store, (state) => state.activeId)
  const draft = useCommentUi(store, (state) => state.draft)
  const detached = useCommentUi(store, (state) => state.detached)
  const listRef = useRef<HTMLDivElement>(null)

  // The conversation chosen in the text (or the one being written) comes into view.
  const focusId = draft ? DRAFT_ID : activeId
  useEffect(() => {
    if (!focusId || !active) return
    listRef.current
      ?.querySelector(`[data-thread-id="${CSS.escape(focusId)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [focusId, active])

  function showText(thread: CommentThread) {
    store.reveal(thread.id)
    // Small screens: the panel covers the text.
    if (!docked) onClose()
  }

  const card = (thread: CommentThread) => {
    const onText = thread.anchor !== null && thread.resolvedAt === null && !detached.has(thread.id)
    return (
      <CommentThreadCard
        key={thread.id}
        workspaceId={workspaceId}
        documentId={documentId}
        thread={thread}
        meId={meId}
        canComment={canComment}
        canDeleteAny={canDeleteAny}
        onDelete={setDeleting}
        active={thread.id === activeId}
        onActivate={thread.resolvedAt === null ? () => store.activate(thread.id) : undefined}
        onShowText={onText ? () => showText(thread) : undefined}
      />
    )
  }

  const panel = (
    <SidePanel
      title="Comments"
      icon={<CommentIcon className="size-5" />}
      active={active}
      onClose={onClose}
    >
      <div
        role="tablist"
        aria-label="Which conversations"
        className="flex shrink-0 gap-1 border-b border-line px-3 py-2"
      >
        <TabButton selected={tab === 'open'} onSelect={() => setTab('open')}>
          Open
        </TabButton>
        <TabButton selected={tab === 'resolved'} onSelect={() => setTab('resolved')}>
          Resolved
        </TabButton>
      </div>

      <div ref={listRef} className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
        {draft && (
          <DraftCommentCard
            workspaceId={workspaceId}
            documentId={documentId}
            store={store}
            draft={draft}
          />
        )}
        {tab === 'open' ? (
          <OpenConversations
            workspaceId={workspaceId}
            documentId={documentId}
            store={store}
            canComment={canComment}
            card={card}
          />
        ) : (
          <ResolvedConversations workspaceId={workspaceId} documentId={documentId} card={card} />
        )}
      </div>
    </SidePanel>
  )

  return (
    <>
      {panel}
      {/* Outside the panel: Esc in the dialog must not close the panel too. */}
      <DeleteCommentDialog
        workspaceId={workspaceId}
        documentId={documentId}
        comment={deleting}
        onClose={() => setDeleting(null)}
      />
    </>
  )
}

function TabButton({
  selected,
  onSelect,
  children,
}: {
  selected: boolean
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onSelect}
      className={cn(
        'h-8 rounded-field px-3 text-small font-medium transition-colors',
        selected ? 'bg-sky-wash text-sky-deep' : 'text-ink-muted hover:text-ink-strong',
      )}
    >
      {children}
    </button>
  )
}

interface ListProps {
  workspaceId: string
  documentId: string
  card: (thread: CommentThread) => ReactNode
}

function OpenConversations({
  workspaceId,
  documentId,
  store,
  canComment,
  card,
}: ListProps & { store: CommentUiStore; canComment: boolean }) {
  const open = useOpenThreads(workspaceId, documentId)
  const add = useAddComment(workspaceId, documentId)
  const order = useCommentUi(store, (state) => state.order)
  const detached = useCommentUi(store, (state) => state.detached)

  const composer = canComment ? (
    <CommentComposer
      label="Comment on the whole document"
      placeholder="Comment on the whole document…"
      submitLabel="Comment"
      onSubmit={(content) => add.mutateAsync({ content })}
    />
  ) : (
    <p className="text-small text-ink-muted">
      You can read the comments. An owner or admin can let you comment.
    </p>
  )

  if (open.isPending) {
    return (
      <>
        {composer}
        <div className="flex justify-center py-6 text-ink-faint">
          <Spinner className="size-5" label="Loading comments" />
        </div>
      </>
    )
  }
  // Not for a failed reload: a comment being written would be lost.
  if (open.isLoadingError) {
    return (
      <QueryError
        what="the comments"
        error={open.error}
        onRetry={() => void open.refetch()}
        retrying={open.isFetching}
      />
    )
  }

  const { threads, hasMore } = open.data
  const anchored = threads.filter((thread) => thread.anchor !== null)
  // In the order of the text once it is placed (until then, oldest first).
  const position = new Map(order.map((id, index) => [id, index]))
  const onText = anchored
    .filter((thread) => !detached.has(thread.id))
    .sort(
      (a, b) =>
        (position.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (position.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    )
  const removed = anchored.filter((thread) => detached.has(thread.id))
  // Newest first: the latest discussion is the one people look for.
  const general = threads.filter((thread) => thread.anchor === null).reverse()

  return (
    <>
      {composer}
      {threads.length === 0 && (
        <p className="py-4 text-center text-small text-ink-muted">
          No open comments.{' '}
          {canComment && 'Select text or use + beside a line to comment on it.'}
        </p>
      )}
      {onText.length > 0 && <Section title="On the text">{onText.map(card)}</Section>}
      {general.length > 0 && <Section title="General">{general.map(card)}</Section>}
      {removed.length > 0 && (
        <Section title="Original text removed">{removed.map(card)}</Section>
      )}
      {hasMore && (
        <Notice tone="info">
          Only the first 500 open conversations are shown. Resolve some to see the rest.
        </Notice>
      )}
    </>
  )
}

function ResolvedConversations({ workspaceId, documentId, card }: ListProps) {
  const resolved = useResolvedThreads(workspaceId, documentId, true)

  if (resolved.isPending) {
    return (
      <div className="flex justify-center py-6 text-ink-faint">
        <Spinner className="size-5" label="Loading resolved conversations" />
      </div>
    )
  }
  if (resolved.isLoadingError) {
    return (
      <QueryError
        what="the resolved conversations"
        error={resolved.error}
        onRetry={() => void resolved.refetch()}
        retrying={resolved.isFetching}
      />
    )
  }

  const threads = flattenResolved(resolved.data)
  if (threads.length === 0) {
    return <p className="py-4 text-center text-small text-ink-muted">No resolved conversations.</p>
  }

  return (
    <>
      {threads.map(card)}
      {resolved.hasNextPage && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void resolved.fetchNextPage()}
            loading={resolved.isFetchingNextPage}
          >
            Show older
          </Button>
        </div>
      )}
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <Eyebrow>{title}</Eyebrow>
      {children}
    </section>
  )
}
