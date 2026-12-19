import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import { staticExtensions } from '../extensions'

/**
 * Stored editor JSON shown read-only: while the live copy is being prepared, and for old
 * versions. Its own module, so pages can load it lazily with the editor code. Remount it
 * (key) to show other content.
 */
export default function StaticDocument({ content }: { content: unknown }) {
  const editor = useEditor({
    immediatelyRender: true,
    extensions: staticExtensions(),
    content: (content ?? null) as JSONContent | null,
    editable: false,
    editorProps: { attributes: { class: 'doc-prose', 'aria-label': 'Document text' } },
  })
  return <EditorContent editor={editor} />
}
