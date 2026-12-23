import type { Editor } from '@tiptap/react'
import { CheckIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import type { PaperIssue } from '../check-paper'

interface CheckDialogProps {
  title: string
  /** What was found; null while the dialog is closed. */
  issues: PaperIssue[] | null
  onClose: () => void
  editor: Editor
  /** The text is on the screen, not its pages. */
  canShow: boolean
}

/** What a paper or resume still needs, each with a way to its place in the text. */
export function CheckDialog({ title, issues, onClose, editor, canShow }: CheckDialogProps) {
  function show(block: number) {
    onClose()
    // Once the dialog has closed: that moves the focus, and the page with it, to its button.
    requestAnimationFrame(() => {
      editor.state.doc.forEach((_node, pos, index) => {
        const element = index === block ? editor.view.nodeDOM(pos) : null
        if (element instanceof HTMLElement) {
          element.scrollIntoView({ block: 'center', behavior: 'smooth' })
        }
      })
    })
  }

  return (
    <Dialog
      open={issues !== null}
      onClose={onClose}
      title={title}
      description="What is missing or left to fill in. It does not judge the writing: the assistant's strict review does."
      size="lg"
    >
      {issues?.length === 0 ? (
        <p className="flex items-center gap-2 text-ui text-ink-strong">
          <CheckIcon className="size-4 text-cyan-deep" />
          Nothing is missing.
        </p>
      ) : (
        <>
          <p className="text-small text-ink-muted">
            {issues?.length === 1 ? '1 thing' : `${issues?.length ?? 0} things`} to look at
          </p>
          <ul className="flex max-h-[55svh] flex-col divide-y divide-line-soft overflow-y-auto">
            {issues?.map(({ text, quote, block }, index) => (
              <li key={index} className="flex items-start gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-ui wrap-anywhere text-ink-strong">{text}</p>
                  {quote && <p className="text-small wrap-anywhere text-ink-muted">{quote}</p>}
                </div>
                {canShow && block !== null && (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={`Show in the text: ${text}`}
                    onClick={() => show(block)}
                  >
                    Show
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  )
}
