import { lazy, Suspense, useEffect, useEffectEvent, useState } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router'
import { UsersIcon } from '@/components/icons'
import { usePanels } from '@/components/layout/panels'
import { Button } from '@/components/ui/button'
import { buttonStyles } from '@/components/ui/button-styles'
import { PageSpinner, Spinner } from '@/components/ui/spinner'
import { QueryError } from '@/components/ui/query-error'
import { Tag } from '@/components/ui/tag'
import { CommentsPanel } from '@/features/comments/components/comments-panel'
import { CommentUiStore } from '@/features/comments/editor/comment-ui-store'
import { useLiveComments } from '@/features/comments/live-comments'
import { useOpenThreads } from '@/features/comments/queries'
import { PrdStrip } from '@/features/prd/components/prd-strip'
import { ShareDialog } from '@/features/sharing/components/share-dialog'
import { useMyDocumentAccess } from '@/features/sharing/queries'
import { VersionPreview } from '@/features/versions/components/version-preview'
import { VersionsPanel } from '@/features/versions/components/versions-panel'
import { useCurrentWorkspace } from '@/features/workspaces/queries'
import { isApiError } from '@/lib/api/api-error'
import { cn } from '@/lib/cn'
import { useDocumentTitle } from '@/lib/document-title'
import { formatDate } from '@/lib/format'
import { DocumentTitle } from '../components/document-title'
import { ItemMenu } from '../components/item-menu'
import { useDocumentActions } from '../document-actions-context'
import { documentTypes } from '../document-types'
import {
  asDocumentPanel,
  asVersionNumber,
  THREAD_PARAM,
  VERSION_PARAM,
  type DocumentPanel,
} from '../panels'
import type { NewDocumentState } from '../paths'
import { useDocument } from '../queries'
import type { DocumentType } from '../types'

/** The heaviest code in the app: each screen is downloaded only when one of its type opens. */
const DocumentEditor = lazy(() => import('@/features/editor/components/document-editor'))
const RoadmapBoard = lazy(() => import('@/features/roadmap/components/roadmap-board'))

/** /w/:workspaceId/d/:documentId: one document, with its live editor. */
export default function DocumentPage() {
  const documentId = useParams().documentId ?? ''
  const location = useLocation()
  const { workspaceId, canEdit } = useDocumentActions()
  const query = useDocument(workspaceId, documentId)
  // Your permission on this document (it can differ from your workspace role).
  const access = useMyDocumentAccess(workspaceId, documentId).data
  const [sharing, setSharing] = useState(false)
  // The shell keeps which panel is open (its rail opens them); this page draws its own two.
  const { panel: openPanelId, openPanel } = usePanels()
  const panel = asDocumentPanel(openPanelId)
  const [searchParams, setSearchParams] = useSearchParams()
  // An older version is shown only while the history is open.
  const previewVersion =
    panel === 'versions' ? asVersionNumber(searchParams.get(VERSION_PARAM)) : null
  // A link to one conversation (a reply notification): shown once, then dropped from the address.
  const linkedThread = panel === 'comments' ? searchParams.get(THREAD_PARAM) : null
  useLiveComments(workspaceId, documentId)
  const document = query.data
  const workspaceName = useCurrentWorkspace().name
  const notFound = query.isError && isApiError(query.error) && query.error.status === 404
  useDocumentTitle(notFound ? 'Document not found' : document?.name, workspaceName)

  function updateParams(change: (params: URLSearchParams) => void) {
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current)
        change(params)
        return params
      },
      { replace: true },
    )
  }

  function forgetLinkedThread() {
    updateParams((params) => params.delete(THREAD_PARAM))
  }

  function previewVersionNumber(versionNumber: number | null) {
    updateParams((params) => {
      if (versionNumber === null) params.delete(VERSION_PARAM)
      else params.set(VERSION_PARAM, String(versionNumber))
    })
  }

  // Checked first: a refetch that finds it gone wins over the copy still in the cache.
  if (notFound) {
    return <DocumentNotFound workspaceId={workspaceId} />
  }

  if (!document) {
    if (query.isError) {
      return (
        <div className="mx-auto max-w-xl">
          <QueryError
            what="this document"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        </div>
      )
    }
    return <PageSpinner label="Loading document" />
  }

  const justCreated = (location.state as NewDocumentState | null)?.justCreated === true
  // Until your exact permission arrives, your workspace role is the best guess.
  const canRename = access ? access.canRename : canEdit

  return (
    // One page width for the title, the editor card and old versions: slightly more than a sheet
    // of A4, or all there is for a board.
    <div
      className={cn(
        'mx-auto flex w-full flex-col gap-4',
        document.type !== 'ROADMAP' && 'max-w-224',
      )}
    >
      {/* The path to it is in the top bar. */}
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <DocumentTitle
              key={document.id}
              document={document}
              canEdit={canRename}
              startEditing={justCreated}
            />
          </div>
          {/* Comments and history open from the panel rail (or the round button on phones). */}
          <div className="flex items-center gap-1">
            {access?.canShare && (
              <Button
                variant="secondary"
                size="sm"
                icon={<UsersIcon className="size-4" />}
                onClick={() => setSharing(true)}
              >
                Share
              </Button>
            )}
            <ItemMenu
              target={{ kind: 'document', item: document }}
              permissions={
                access && {
                  rename: access.canRename,
                  move: access.canMove,
                  remove: access.canDelete,
                }
              }
            />
          </div>
        </div>
        <p className="flex flex-wrap items-center gap-2 text-small text-ink-muted">
          {document.type !== 'DOCUMENT' && (
            <Tag tone="sky">{documentTypes[document.type].label}</Tag>
          )}
          Updated {formatDate(document.updatedAt)}
          {/* "View only" is shown by the editor itself; commenting is worth a word here. */}
          {access?.effectiveAccess === 'COMMENTER' && <Tag>Can comment</Tag>}
        </p>
      </div>

      {access?.canShare && (
        <ShareDialog
          open={sharing}
          onClose={() => setSharing(false)}
          workspaceId={workspaceId}
          documentId={document.id}
          documentName={document.name}
          myAccess={access}
        />
      )}

      {document.type === 'PRD' && (
        <PrdStrip
          key={`prd-${document.id}`}
          workspaceId={workspaceId}
          documentId={document.id}
          canEdit={access?.canEdit ?? false}
          canApprove={access?.canManageAccess ?? false}
        />
      )}

      {/* Keyed: another document gets a fresh live session and comment state. */}
      <DocumentBody
        key={document.id}
        workspaceId={workspaceId}
        documentId={document.id}
        name={document.name}
        type={document.type}
        canComment={access?.canComment ?? false}
        canEdit={access?.canEdit ?? false}
        isManager={access?.canManageAccess ?? false}
        panel={panel}
        anyPanelOpen={openPanelId !== null}
        openPanel={openPanel}
        previewVersion={previewVersion}
        onPreviewVersion={previewVersionNumber}
        linkedThread={linkedThread}
        onLinkedThreadShown={forgetLinkedThread}
      />
    </div>
  )
}

interface DocumentBodyProps {
  workspaceId: string
  documentId: string
  name: string
  /** Which screen it opens in. */
  type: DocumentType
  canComment: boolean
  canEdit: boolean
  /** You are a workspace owner or admin: deleting versions and anyone's comments, publishing. */
  isManager: boolean
  /** This document's panel in front, if it is one of them. */
  panel: DocumentPanel | null
  /** Any panel is open (the chat, say): a comment being written is kept meanwhile. */
  anyPanelOpen: boolean
  openPanel: (panel: DocumentPanel | null) => void
  /** The older version shown in place of the document, if any. */
  previewVersion: number | null
  onPreviewVersion: (versionNumber: number | null) => void
  /** The conversation a link asked for (comments panel only). */
  linkedThread: string | null
  onLinkedThreadShown: () => void
}

/**
 * The editor, and the document's side panels (drawn by the app shell beside the page, so the
 * page itself never changes width). A panel opened once stays mounted, hidden, while another
 * is in front: switching back is instant and keeps what was in it.
 */
function DocumentBody({
  workspaceId,
  documentId,
  name,
  type,
  canComment,
  canEdit,
  isManager,
  panel,
  anyPanelOpen,
  openPanel,
  previewVersion,
  onPreviewVersion,
  linkedThread,
  onLinkedThreadShown,
}: DocumentBodyProps) {
  const [store] = useState(() => new CommentUiStore())
  const threads = useOpenThreads(workspaceId, documentId).data?.threads

  // The panels opened so far on this document.
  const [opened, setOpened] = useState<ReadonlySet<DocumentPanel>>(
    () => new Set(panel ? [panel] : []),
  )
  if (panel && !opened.has(panel)) setOpened(new Set([...opened, panel]))

  useEffect(() => store.setThreads(threads), [store, threads])

  // Once the conversations have loaded: the linked one is shown as the one being read (if it is
  // still open; a resolved or deleted one just leaves the panel open).
  const onLinkedShown = useEffectEvent(() => onLinkedThreadShown())
  useEffect(() => {
    if (!linkedThread || threads === undefined) return
    if (threads.some((thread) => thread.id === linkedThread)) store.activate(linkedThread)
    onLinkedShown()
  }, [store, linkedThread, threads])

  // A comment started, highlighted text or a comment marker clicked: the comments open.
  const onAttention = useEffectEvent(() => openPanel('comments'))
  useEffect(() => store.setAttentionHandler(() => onAttention()), [store])

  // The comment being written lives in the comments panel: kept while another panel is in
  // front (it is still there when you come back), dropped when the panels are closed.
  useEffect(() => {
    if (!anyPanelOpen) {
      store.cancelDraft()
      store.activate(null)
    }
  }, [store, anyPanelOpen])

  return (
    <>
      {previewVersion !== null && (
        <VersionPreview
          key={previewVersion}
          workspaceId={workspaceId}
          documentId={documentId}
          type={type}
          versionNumber={previewVersion}
          canRestore={canEdit}
          canDelete={isManager}
          onExit={() => onPreviewVersion(null)}
        />
      )}
      {/* Hidden, not closed, during a preview: going back is instant and the session stays. */}
      <div hidden={previewVersion !== null}>
        <Suspense fallback={<EditorLoading />}>
          {type === 'ROADMAP' ? (
            <RoadmapBoard workspaceId={workspaceId} documentId={documentId} />
          ) : (
            <DocumentEditor
              workspaceId={workspaceId}
              documentId={documentId}
              name={name}
              type={type}
              comments={{ store, canComment }}
              canPublish={isManager}
            />
          )}
        </Suspense>
      </div>
      {opened.has('comments') && (
        <CommentsPanel
          workspaceId={workspaceId}
          documentId={documentId}
          store={store}
          canComment={canComment}
          canDeleteAny={isManager}
          active={panel === 'comments'}
          onClose={() => openPanel(null)}
        />
      )}
      {opened.has('versions') && (
        <VersionsPanel
          workspaceId={workspaceId}
          documentId={documentId}
          canEdit={canEdit}
          selected={previewVersion}
          onSelect={onPreviewVersion}
          active={panel === 'versions'}
          onClose={() => openPanel(null)}
        />
      )}
    </>
  )
}

function EditorLoading() {
  return (
    <div className="flex min-h-[50svh] items-center justify-center rounded-panel bg-canvas text-ink-faint shadow-sheet">
      <Spinner className="size-5" label="Loading the editor" />
    </div>
  )
}

function DocumentNotFound({ workspaceId }: { workspaceId: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <h1 className="text-title">This document isn't here</h1>
      <p className="text-body text-ink-muted">
        It may have been deleted, or you don't have access to it.
      </p>
      <Link to={`/w/${workspaceId}`} className={buttonStyles({ variant: 'primary' })}>
        Back to the workspace
      </Link>
    </div>
  )
}
