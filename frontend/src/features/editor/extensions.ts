import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import type { Extensions } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { CommentHighlights } from '@/features/comments/editor/comment-highlights'
import type { CommentUiStore } from '@/features/comments/editor/comment-ui-store'

/*
 * The document schema. The server stores documents as this editor's ProseMirror JSON and reads
 * the live Yjs copy without knowing the node types, so new extensions need no backend change.
 * Changing or removing a node type, however, affects documents already saved with it.
 */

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
    Placeholder.configure({ placeholder }),
  ]
}

interface LiveOptions {
  doc: Y.Doc
  awareness: Awareness
  /** Your own name and caret colour (others see the name the server stamps). */
  user: { name: string; color: string }
  /** The page's comments: their text is highlighted. */
  comments: CommentUiStore | null
}

/**
 * The live editor: content lives in the shared Yjs document (field "default", as the server
 * reads it); carets and selections of the others come from the shared presence.
 */
export function collaborativeExtensions({
  doc,
  awareness,
  user,
  comments,
}: LiveOptions): Extensions {
  return [
    ...contentExtensions('Start writing…'),
    Collaboration.configure({ document: doc }),
    // The caret extension expects a provider; only its `awareness` is used.
    CollaborationCaret.configure({ provider: { awareness }, user }),
    // After Collaboration: it reads the shared document's positions.
    CommentHighlights.configure({ store: comments }),
  ]
}

/** Read-only rendering of stored JSON, shown while the live copy is being prepared. */
export function staticExtensions(): Extensions {
  return contentExtensions('')
}
