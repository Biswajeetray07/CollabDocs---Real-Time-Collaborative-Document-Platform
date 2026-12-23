import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import type { Extensions } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { CommentHighlights } from '@/features/comments/editor/comment-highlights'
import type { CommentUiStore } from '@/features/comments/editor/comment-ui-store'
import type { DocumentType } from '@/features/documents/types'
import { Citation } from './citation'
import { DraftPreviews } from './draft-preview'
import { EditSuggestions } from './edit-suggestions'
import { Equation, InlineMath } from './equation'
import { PaperNumbers, TableCaption } from './paper-extensions'
import { Requirement, RequirementList } from './requirement-list'
import { ResumeEntry } from './resume-entry'
import { PAPER_HINTS, PRD_HINTS, RESUME_HINTS, sectionHints } from './section-hints'

/*
 * The document schema. The server stores documents as this editor's ProseMirror JSON and reads
 * the live Yjs copy without knowing the node types, so new extensions need no backend change.
 * Changing or removing a node type, however, affects documents already saved with it.
 */

/** Shown in an empty document, until something is typed. */
const PLACEHOLDER = 'Start writing…'
const BLOG_PLACEHOLDER = [
  'Opening: why should someone read this?',
  'Main points: a heading for each, with an example.',
  'Ending: what should readers remember, or do next?',
].join('\n')

function contentExtensions(placeholder: string): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
      // Undo/redo comes from the collaboration extension: it only undoes your own changes.
      undoRedo: false,
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit,
    Placeholder.configure({ placeholder }),
  ]
}

interface LiveOptions {
  /** Adds what only this type of document has. */
  type: DocumentType
  doc: Y.Doc
  awareness: Awareness
  /** Your own name and caret colour (others see the name the server stamps). */
  user: { name: string; color: string }
  /** The page's comments: their text is highlighted. */
  comments: CommentUiStore | null
  /** Research papers: opens the choice of sources; `typed` when it was asked for with "@". */
  onCite: (typed: boolean) => void
  /** Research papers: opens the writing of a formula; `typed` when it was asked for with "$$". */
  onMath: (typed: boolean) => void
}

/**
 * The live editor: content lives in the shared Yjs document (field "default", as the server
 * reads it); carets and selections of the others come from the shared presence.
 */
export function collaborativeExtensions({
  type,
  doc,
  awareness,
  user,
  comments,
  onCite,
  onMath,
}: LiveOptions): Extensions {
  return [
    ...contentExtensions(type === 'BLOG_POST' ? BLOG_PLACEHOLDER : PLACEHOLDER),
    ...(type === 'PRD' ? [RequirementList, Requirement, sectionHints(PRD_HINTS)] : []),
    ...(type === 'RESEARCH_PAPER'
      ? [
          TableCaption,
          Citation.configure({ onCite }),
          InlineMath,
          Equation.configure({ onMath }),
          PaperNumbers,
          sectionHints(PAPER_HINTS),
        ]
      : []),
    ...(type === 'RESUME' ? [ResumeEntry, sectionHints(RESUME_HINTS)] : []),
    Collaboration.configure({ document: doc }),
    // The caret extension expects a provider; only its `awareness` is used.
    CollaborationCaret.configure({ provider: { awareness }, user }),
    // After Collaboration: it reads the shared document's positions.
    CommentHighlights.configure({ store: comments }),
    EditSuggestions,
    DraftPreviews,
  ]
}

/** Read-only rendering of stored JSON of any type: before the live copy is ready, old versions. */
export function staticExtensions(): Extensions {
  return [
    ...contentExtensions(''),
    RequirementList,
    Requirement,
    TableCaption,
    Citation,
    InlineMath,
    Equation,
    ResumeEntry,
  ]
}
