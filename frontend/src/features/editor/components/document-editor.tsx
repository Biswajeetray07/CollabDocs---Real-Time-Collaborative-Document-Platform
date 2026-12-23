import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react'
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { EyeIcon, PenIcon } from '@/components/icons'
import { usePanels } from '@/components/layout/panels'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Spinner } from '@/components/ui/spinner'
import { Tag } from '@/components/ui/tag'
import { askAboutSelection, registerAssistantEditor } from '@/features/assistant/editor-bridge'
import { CommentAffordances } from '@/features/comments/components/comment-affordances'
import type { CommentUiStore } from '@/features/comments/editor/comment-ui-store'
import { BlogStrip } from '@/features/blog/components/blog-strip'
import { OutlineMenu } from '@/features/blog/components/outline-menu'
import type { DocumentType } from '@/features/documents/types'
import { CiteDialog } from '@/features/paper/components/cite-dialog'
import { MathDialog } from '@/features/paper/components/math-dialog'
import { PageView } from '@/features/paper/components/page-view'
import { PaperSheet } from '@/features/paper/components/paper-sheet'
import { PaperStrip } from '@/features/paper/components/paper-strip'
import { usePaperDetails } from '@/features/paper/hooks'
import { paperPages } from '@/features/paper/lay-out-pages'
import { resumePages } from '@/features/resume/build-resume'
import { ResumeStrip } from '@/features/resume/components/resume-strip'
import { describeLength } from '@/features/resume/designs'
import { useResumeDetails } from '@/features/resume/hooks'
import { cn } from '@/lib/cn'
import { cite, selectedCites, typeAtSign } from '../citation'
import type { SyncStatus } from '../collab-session'
import { editorDrafts } from '../draft-preview'
import { editReview } from '../edit-suggestions'
import { mathAtCursor, putMath, removeMath, selectedMath, typeDollarSign } from '../equation'
import { collaborativeExtensions } from '../extensions'
import { setPaperDetails } from '../paper-extensions'
import type { Person } from '../presence'
import { useCollabSession } from '../use-collab-session'
import { ClosedNotice, PresenceAvatars, SaveStatus } from './collab-status'
import { EditReviewBar } from './edit-review-bar'
import { EditorToolbar } from './editor-toolbar'
import { ExportMenu } from './export-menu'
import { LeaveGuard } from './leave-guard'
import StaticDocument from './static-document'

interface DocumentEditorProps {
  workspaceId: string
  documentId: string
  /** Title and file name of exports. */
  name: string
  type: DocumentType
  /** The page's comments: highlighted in the text, and started from it if you may comment. */
  comments?: { store: CommentUiStore; canComment: boolean }
  /** You are a workspace owner or admin: publishing (blog posts only). */
  canPublish: boolean
}

/**
 * The live, shared editor of one document (loaded lazily by the document page; mount it with
 * key={documentId}). Saving is automatic: the server keeps every change it confirms.
 */
export default function DocumentEditor({
  workspaceId,
  documentId,
  name,
  type,
  comments,
  canPublish,
}: DocumentEditorProps) {
  const { session, snapshot } = useCollabSession(workspaceId, documentId)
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
      <LeaveGuard snapshot={snapshot} />
      {phase.kind === 'failed' && <Notice tone="error">{phase.message}</Notice>}
      <LiveEditor
        key={generation}
        workspaceId={workspaceId}
        documentId={documentId}
        name={name}
        type={type}
        doc={doc}
        awareness={awareness}
        user={{ name: session.user.name, color: session.color }}
        people={people}
        editable={canEdit && phase.kind === 'ready'}
        canEdit={canEdit}
        live={phase.kind === 'ready'}
        // The error above says what was not saved.
        status={phase.kind === 'failed' ? null : status}
        seed={phase.kind === 'seeding' ? phase.content : undefined}
        onSeeded={() => session.markSeeded()}
        commentStore={comments?.store ?? null}
        canComment={comments?.canComment ?? false}
        canPublish={canPublish}
      />
    </div>
  )
}

interface LiveEditorProps {
  workspaceId: string
  documentId: string
  name: string
  type: DocumentType
  doc: Y.Doc
  awareness: Awareness
  user: { name: string; color: string }
  people: Person[]
  editable: boolean
  canEdit: boolean
  /** Synced with the server (not still loading the stored content). */
  live: boolean
  status: SyncStatus | null
  /** Stored content this client must load into the empty live document. */
  seed: unknown
  onSeeded: () => void
  commentStore: CommentUiStore | null
  canComment: boolean
  canPublish: boolean
}

function LiveEditor({
  workspaceId,
  documentId,
  name,
  type,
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
  canPublish,
}: LiveEditorProps) {
  // Research papers: choosing what to cite, and whether "@" was typed for it.
  const [citing, setCiting] = useState<'typed' | 'button' | null>(null)
  // The same for a formula, and "$$".
  const [writingMath, setWritingMath] = useState<'typed' | 'button' | null>(null)

  // Mounted per Yjs document (key={generation}), so the options never need to change.
  const editor = useEditor({
    // No server rendering here: the editor exists from the first render (never null).
    immediatelyRender: true,
    extensions: collaborativeExtensions({
      type,
      doc,
      awareness,
      user,
      comments: commentStore,
      onCite: (typed) => setCiting(typed ? 'typed' : 'button'),
      onMath: (typed) => setWritingMath(typed ? 'typed' : 'button'),
    }),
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
    () =>
      registerAssistantEditor({
        documentType: type,
        documentId,
        editor,
        review: editReview,
        drafts: editorDrafts,
        canEdit: editable,
      }),
    [type, documentId, editor, editable],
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

  const isBlogPost = type === 'BLOG_POST'
  const isResearchPaper = type === 'RESEARCH_PAPER'
  const isResume = type === 'RESUME'

  const paperDetails = usePaperDetails(workspaceId, documentId, { enabled: isResearchPaper })
  const paper = paperDetails.data
  const paperFormat = paper?.format
  const sources = paper?.sources
  useEffect(() => {
    if (paperFormat && sources) setPaperDetails(editor, { format: paperFormat, sources })
  }, [editor, paperFormat, sources])

  function stopCiting() {
    // Closed without choosing: they wanted the character.
    if (citing === 'typed' && editor.isEditable) typeAtSign(editor)
    setCiting(null)
  }

  function stopWritingMath() {
    if (writingMath === 'typed' && editor.isEditable) typeDollarSign(editor)
    setWritingMath(null)
  }

  const resumeDetails = useResumeDetails(workspaceId, documentId, { enabled: isResume })
  const resume = resumeDetails.data

  /** For Page view and the PDF of documents that have pages of their own. */
  const makePages = useMemo(() => {
    const { schema } = editor
    if (paper) return (content: JSONContent) => paperPages(schema, name, paper, content)
    if (resume) return (content: JSONContent) => resumePages(schema, resume, content)
    return undefined
  }, [editor, name, paper, resume])

  const [pageView, setPageView] = useState(false)
  const showsPages = pageView && makePages !== undefined

  const page = (
    // Page view: the pages lie on the desk themselves, under a bar of their own.
    <Paper bare={showsPages}>
      {/* The card's top strip; stays in view under the app's top bar (h-14) while you scroll. */}
      <div
        className={cn(
          'sticky top-14 z-20 flex flex-wrap items-center justify-between gap-2 bg-canvas/95 px-3 py-2 backdrop-blur sm:px-4',
          showsPages
            ? 'mb-4 rounded-panel shadow-edge'
            : '-mx-6 mb-8 rounded-t-panel border-b border-line sm:-mx-10',
        )}
      >
        {showsPages ? (
          <Tag tone="grey">Page view</Tag>
        ) : canEdit ? (
          <EditorToolbar
            editor={editor}
            type={type}
            onCite={() => setCiting('button')}
            onMath={() => setWritingMath('button')}
          />
        ) : (
          <Tag tone="grey">View only</Tag>
        )}
        <div className="ml-auto flex items-center gap-3">
          {makePages && (
            <Button
              variant="secondary"
              size="sm"
              icon={showsPages ? <PenIcon className="size-4" /> : <EyeIcon className="size-4" />}
              onClick={() => setPageView(!showsPages)}
            >
              {showsPages ? 'Back to writing' : 'Page view'}
            </Button>
          )}
          {(isBlogPost || isResearchPaper) && !showsPages && (
            <OutlineMenu editor={editor} paperFormat={paperFormat} />
          )}
          <PresenceAvatars people={people} />
          {status && <SaveStatus status={status} />}
          <ExportMenu
            editor={editor}
            name={name}
            type={type}
            makePages={makePages}
            paper={paper}
            resume={resume}
          />
        </div>
        {editable && !showsPages && <EditReviewBar editor={editor} />}
      </div>
      {showsPages && (
        <PageView
          editor={editor}
          makePages={makePages}
          describe={resume && ((count) => describeLength(count, resume.design))}
        />
      )}
      {/* Only hidden behind the pages: the editor stays as it was left. */}
      <div hidden={showsPages}>
        {isResearchPaper ? (
          <PaperSheet name={name} details={paper}>
            <EditorContent editor={editor} />
          </PaperSheet>
        ) : (
          <EditorContent
            editor={editor}
            className={isBlogPost ? 'article-text' : isResume ? 'resume-text' : undefined}
          />
        )}
      </div>
      {commentStore && live && !showsPages && (
        <CommentAffordances
          editor={editor}
          store={commentStore}
          canComment={canComment}
          onAskAi={askAi}
        />
      )}
    </Paper>
  )
  if (isResearchPaper) {
    return (
      <>
        <PaperStrip
          workspaceId={workspaceId}
          documentId={documentId}
          name={name}
          query={paperDetails}
          editor={editor}
          canEdit={canEdit}
          showsPages={showsPages}
        />
        {page}
        {paper && (
          <CiteDialog
            open={citing !== null && editable}
            workspaceId={workspaceId}
            documentId={documentId}
            details={paper}
            cites={citing === null ? null : selectedCites(editor)}
            onCite={(cites) => {
              cite(editor, cites)
              setCiting(null)
            }}
            onClose={stopCiting}
          />
        )}
        <MathDialog
          open={writingMath !== null && editable}
          formula={writingMath === null ? null : mathAtCursor(editor, writingMath === 'typed')}
          isNew={selectedMath(editor) === null}
          onSave={(formula) => {
            putMath(editor, formula, writingMath === 'typed')
            setWritingMath(null)
          }}
          onRemove={() => {
            removeMath(editor)
            setWritingMath(null)
          }}
          onClose={stopWritingMath}
        />
      </>
    )
  }
  if (isResume) {
    return (
      <>
        <ResumeStrip
          workspaceId={workspaceId}
          documentId={documentId}
          query={resumeDetails}
          editor={editor}
          makePages={makePages}
          canEdit={canEdit}
          showsPages={showsPages}
        />
        {page}
      </>
    )
  }
  if (!isBlogPost) return page

  return (
    <>
      <BlogStrip
        workspaceId={workspaceId}
        documentId={documentId}
        name={name}
        editor={editor}
        canEdit={canEdit}
        canPublish={canPublish}
      />
      {page}
    </>
  )
}

/**
 * The document's page card. The text fills it; the side padding is where the comment bubbles,
 * the "+" and the selection buttons sit, clear of the text.
 */
function Paper({ children, bare = false }: { children: ReactNode; bare?: boolean }) {
  return (
    // Positioned: the comment buttons are placed over it.
    // The white sheet on the desk: its edge and shadow are outside it, so the toolbar's
    // background at the top covers neither. Bare: what is inside brings sheets of its own.
    <div
      className={cn(
        'relative min-h-[50svh]',
        !bare && 'rounded-panel bg-canvas px-6 pb-16 shadow-sheet sm:px-10',
      )}
    >
      {children}
    </div>
  )
}
