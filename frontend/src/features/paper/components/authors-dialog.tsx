import { useState, type FormEvent } from 'react'
import { PlusIcon, TrashIcon } from '@/components/icons'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  MAX_AFFILIATION_LENGTH,
  MAX_AUTHOR_NAME_LENGTH,
  MAX_AUTHORS,
  type PaperAuthor,
} from '../types'

interface AuthorsDialogProps {
  open: boolean
  onClose: () => void
  authors: PaperAuthor[]
  /** Resolves once saved; rejects (after telling you why) if it was not. */
  onSave: (authors: PaperAuthor[]) => Promise<unknown>
}

/** Who wrote the paper, in the order they are printed. */
export function AuthorsDialog({ open, onClose, authors, onSave }: AuthorsDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Authors"
      description="In the order they are printed. Affiliation and email are optional."
      size="lg"
    >
      {/* Drawn only while the dialog is open, so it always starts from the saved list. */}
      <AuthorsForm authors={authors} onSave={onSave} onClose={onClose} />
    </Dialog>
  )
}

type Row = PaperAuthor & { id: string }

const newRow = (author?: PaperAuthor): Row => ({
  id: crypto.randomUUID(),
  name: '',
  affiliation: '',
  email: '',
  ...author,
})

function AuthorsForm({ authors, onSave, onClose }: Omit<AuthorsDialogProps, 'open'>) {
  const [rows, setRows] = useState(() =>
    authors.length > 0 ? authors.map((author) => newRow(author)) : [newRow()],
  )
  const [saving, setSaving] = useState(false)

  function change(id: string, changes: Partial<PaperAuthor>) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...changes } : row)))
  }

  function moveUp(index: number) {
    setRows((current) => {
      const next = [...current]
      ;[next[index - 1], next[index]] = [next[index], next[index - 1]]
      return next
    })
  }

  const isEmpty = ({ name, affiliation, email }: Row) => !(name + affiliation + email).trim()

  function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    const filled = rows
      .filter((row) => !isEmpty(row))
      .map(({ name, affiliation, email }) => ({
        name: name.trim(),
        affiliation: affiliation.trim(),
        email: email.trim(),
      }))
    onSave(filled).then(onClose, () => setSaving(false))
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <ol className="flex max-h-[50svh] flex-col gap-3 overflow-y-auto p-0.5">
        {rows.map((row, index) => (
          <li key={row.id} className="flex flex-col gap-2 rounded-card p-3 ring-1 ring-line-soft ring-inset">
            <div className="flex items-center justify-between">
              <span className="text-small font-medium text-ink-muted">Author {index + 1}</span>
              <div className="flex items-center gap-1">
                {index > 0 && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => moveUp(index)}>
                    Move up
                  </Button>
                )}
                <IconButton
                  type="button"
                  label={`Remove author ${index + 1}`}
                  size="sm"
                  onClick={() => setRows((current) => current.filter(({ id }) => id !== row.id))}
                >
                  <TrashIcon className="size-4" />
                </IconButton>
              </div>
            </div>
            <Input
              aria-label="Name"
              placeholder="Name"
              value={row.name}
              maxLength={MAX_AUTHOR_NAME_LENGTH}
              // An empty row is just left out; one with an affiliation needs a name too.
              required={!isEmpty(row)}
              pattern=".*\S.*"
              title="An author needs a name"
              onChange={(event) => change(row.id, { name: event.target.value })}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                aria-label="Affiliation"
                placeholder="University or company"
                value={row.affiliation}
                maxLength={MAX_AFFILIATION_LENGTH}
                onChange={(event) => change(row.id, { affiliation: event.target.value })}
              />
              <Input
                type="email"
                aria-label="Email"
                placeholder="Email"
                value={row.email}
                maxLength={254}
                onChange={(event) => change(row.id, { email: event.target.value })}
              />
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          icon={<PlusIcon className="size-4" />}
          disabled={rows.length >= MAX_AUTHORS}
          onClick={() => setRows((current) => [...current, newRow()])}
        >
          Add author
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            Save
          </Button>
        </div>
      </div>
    </form>
  )
}
