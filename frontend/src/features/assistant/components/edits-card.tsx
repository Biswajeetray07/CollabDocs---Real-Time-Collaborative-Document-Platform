import { Button } from '@/components/ui/button'
import type { AnswerEdit } from '../types'

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

function listOf(parts: [number, (count: number) => string][]): string {
  return parts
    .filter(([count]) => count > 0)
    .map(([count, label]) => label(count))
    .join(', ')
}

interface EditsCardProps {
  edits: AnswerEdit[]
  /** The accept button when everything is new text, e.g. "Add to PRD". */
  addLabel?: string
  /** From a saved chat: their place in the document is not known any more, so they are only read. */
  earlier?: boolean
  onShow: () => void
  /** Accepts or rejects all that are still waiting. */
  onDecide: (accept: boolean) => void
}

/** What the assistant suggests changing in the document, and what became of it. */
export function EditsCard({ edits, addLabel, earlier, onShow, onDecide }: EditsCardProps) {
  // Text for an empty requirement or list item replaces nothing.
  const kindOf = ({ action, excerpt }: AnswerEdit) =>
    action === 'replace' && !excerpt.trim() ? 'insert_after' : action
  const doing = (action: AnswerEdit['action']) =>
    edits.filter((edit) => kindOf(edit) === action).length
  const onlyAdds = doing('insert_after') === edits.length
  const having = (...states: AnswerEdit['state'][]) =>
    edits.filter((edit) => states.includes(edit.state)).length
  const pending = having('pending')

  return (
    <div className="flex flex-col gap-2 rounded-card p-3 ring-1 ring-line ring-inset">
      <p className="text-small font-medium text-ink-strong">
        {listOf([
          [doing('delete'), (count) => `${count} removed`],
          [doing('replace'), (count) => `${count} reworded`],
          [doing('insert_after'), (count) => `${count} added`],
        ])}
      </p>
      <p className="text-caption text-ink-muted" aria-live="polite">
        {listOf([
          [pending, (count) => (earlier ? `${count} not decided` : `${count} waiting for you`)],
          [having('accepted'), (count) => `${count} accepted`],
          [having('rejected'), (count) => `${count} rejected`],
          [having('replaced'), (count) => `${count} replaced by newer suggestions`],
          [
            having('outdated'),
            (count) => `${plural(count, 'suggestion')} dropped, as that text has changed`,
          ],
        ])}
      </p>
      {pending > 0 && earlier && (
        <>
          <ul className="flex max-h-60 flex-col gap-2 overflow-y-auto text-small wrap-anywhere">
            {edits
              .filter((edit) => edit.state === 'pending')
              .map(({ id, action, text, excerpt }) => (
                <li key={id} className="border-l-2 border-line pl-2 whitespace-pre-wrap">
                  {action === 'delete' ? <del className="text-ink-muted">{excerpt}</del> : text}
                </li>
              ))}
          </ul>
          <p className="text-caption text-ink-muted">Ask again to add these to the document.</p>
        </>
      )}
      {pending > 0 && !earlier && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" onClick={() => onDecide(true)}>
            {(onlyAdds && addLabel) || 'Accept all'}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onDecide(false)}>
            Reject all
          </Button>
          <Button size="sm" variant="ghost" onClick={onShow}>
            Show in document
          </Button>
        </div>
      )}
    </div>
  )
}
