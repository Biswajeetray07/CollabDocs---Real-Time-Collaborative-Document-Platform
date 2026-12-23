import { useEditorState, type Editor } from '@tiptap/react'
import { Button } from '@/components/ui/button'
import { decideAll, scrollToEdits, waitingEdits } from '../edit-suggestions'

/** Under the toolbar while changes from the assistant wait in the text. */
export function EditReviewBar({ editor }: { editor: Editor }) {
  const waiting = useEditorState({ editor, selector: ({ editor }) => waitingEdits(editor.state) })
  if (waiting === 0) return null

  return (
    <div className="flex basis-full flex-wrap items-center gap-2 border-t border-line pt-2">
      <button
        type="button"
        onClick={() => scrollToEdits(editor)}
        className="rounded-chip text-small font-medium text-ink-strong underline decoration-sky decoration-[1.5px] underline-offset-4 hover:decoration-sky-deep"
      >
        {waiting === 1 ? '1 suggested change' : `${waiting} suggested changes`}
      </button>
      <span className="text-caption text-ink-faint">Only you see them until you accept.</span>
      <div className="ml-auto flex items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => decideAll(editor, false)}>
          Reject all
        </Button>
        <Button size="sm" onClick={() => decideAll(editor, true)}>
          Accept all
        </Button>
      </div>
    </div>
  )
}
