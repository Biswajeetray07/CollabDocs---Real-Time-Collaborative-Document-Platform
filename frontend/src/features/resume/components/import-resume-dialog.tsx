import { useId, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Textarea, TextField } from '@/components/ui/input'
import { cleanUrl } from '@/features/editor/clean-url'
import { useResumeDetails, useUpdateResume } from '../hooks'
import { readOldResume } from '../old-resume'
import { MAX_LINKS, RESUME_LIMITS, type ResumeDetails } from '../types'

interface ImportResumeProps {
  workspaceId: string
  documentId: string
  onClose: () => void
  /** Asks the assistant to sort the rest of the text into the resume. */
  onSort: (text: string) => void
}

/** What the assistant is asked must fit in one message (8,000 characters). */
const MAX_TEXT = 7_500

const FIELDS = [
  { field: 'fullName', label: 'Name' },
  { field: 'headline', label: 'Headline' },
  { field: 'email', label: 'Email', type: 'email' },
  { field: 'phone', label: 'Phone', type: 'tel' },
  { field: 'city', label: 'City' },
  { field: 'links', label: 'Links' },
] as const
type Field = (typeof FIELDS)[number]['field']

export function ImportResumeDialog({ open, ...props }: ImportResumeProps & { open: boolean }) {
  return (
    <Dialog
      open={open}
      onClose={props.onClose}
      title="Import an old resume"
      description="Copy all the text of your old resume and paste it here. The assistant sorts it into sections, and you accept or reject each one."
      size="lg"
    >
      <ImportForm {...props} />
    </Dialog>
  )
}

/** Web addresses typed or found, as they are saved. */
const toLinks = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((link) => cleanUrl(link) ?? '')
    .filter((url) => /^https?:/.test(url) && url.length <= RESUME_LIMITS.link)
    .slice(0, MAX_LINKS)

function ImportForm({ workspaceId, documentId, onClose, onSort }: ImportResumeProps) {
  const id = useId()
  const { data: details } = useResumeDetails(workspaceId, documentId, { enabled: true })
  const update = useUpdateResume(workspaceId, documentId)
  const [pasted, setPasted] = useState('')
  const [typed, setTyped] = useState<Partial<Record<Field, string>>>({})

  const old = readOldResume(pasted)
  const found = { ...old, links: old.links.join(', ') }
  // What the resume has already stays as it is.
  const fields = FIELDS.filter(
    ({ field }) => details && details[field].length === 0 && (found[field] || field in typed),
  )
  const tooLong = old.text.length > MAX_TEXT

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!details || !pasted.trim() || tooLong) return
    const changes: Partial<ResumeDetails> = {}
    for (const { field } of fields) {
      const value = (typed[field] ?? found[field]).trim()
      if (field === 'links') changes.links = toLinks(value)
      else changes[field] = value
    }
    if (fields.length > 0) update.mutate(changes)
    onClose()
    if (old.text) onSort(old.text)
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label htmlFor={id} className="text-ui font-medium text-ink-strong">
          Your old resume
        </label>
        <Textarea
          id={id}
          value={pasted}
          onChange={(event) => setPasted(event.target.value)}
          rows={10}
          required
          aria-invalid={tooLong || undefined}
          aria-describedby={`${id}-message`}
        />
        <p
          id={`${id}-message`}
          className={tooLong ? 'text-small text-coral-deep' : 'text-small text-ink-muted'}
        >
          {tooLong
            ? `This is ${old.text.length.toLocaleString()} characters, and ${MAX_TEXT.toLocaleString()} fit at a time. Import the first half, then the rest.`
            : 'Email, phone and links are not sent to the assistant.'}
        </p>
      </div>

      {fields.length > 0 && (
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-small text-ink-muted">
            Found in it, for the top of your resume. Correct what is wrong:
          </legend>
          {fields.map(({ field, label, ...options }) => (
            <TextField
              key={field}
              label={label}
              type={'type' in options ? options.type : 'text'}
              value={typed[field] ?? found[field]}
              maxLength={field === 'links' ? undefined : RESUME_LIMITS[field]}
              onChange={(event) => setTyped({ ...typed, [field]: event.target.value })}
            />
          ))}
        </fieldset>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!details || !pasted.trim() || tooLong}>
          Import
        </Button>
      </div>
    </form>
  )
}
