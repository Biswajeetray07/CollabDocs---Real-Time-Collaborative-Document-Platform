import { useId, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { TextField } from '@/components/ui/input'
import { cleanUrl } from '../clean-url'

interface LinkDialogProps {
  open: boolean
  /** The link under the cursor, if any (then it can also be removed). */
  initialUrl: string
  onClose: () => void
  /** A cleaned-up address, or null to remove the link. */
  onSubmit: (url: string | null) => void
}

/** Adds, changes or removes the link on the selected text. */
export function LinkDialog({ open, initialUrl, onClose, onSubmit }: LinkDialogProps) {
  const formId = useId()
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={initialUrl ? 'Edit link' : 'Add link'}
      size="sm"
      footer={
        <>
          {initialUrl && (
            <Button variant="secondary" onClick={() => onSubmit(null)} className="mr-auto">
              Remove link
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId}>
            {initialUrl ? 'Save' : 'Add link'}
          </Button>
        </>
      }
    >
      <LinkForm id={formId} initialUrl={initialUrl} onSubmit={onSubmit} />
    </Dialog>
  )
}

function LinkForm({
  id,
  initialUrl,
  onSubmit,
}: {
  id: string
  initialUrl: string
  onSubmit: (url: string | null) => void
}) {
  const [url, setUrl] = useState(initialUrl)
  const [problem, setProblem] = useState<string>()

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // Empty (null) removes the link.
    const cleaned = cleanUrl(url)
    if (cleaned === undefined) {
      setProblem('Enter a web address (https://…) or an email address (mailto:…).')
      return
    }
    onSubmit(cleaned)
  }

  return (
    <form id={id} noValidate onSubmit={handleSubmit}>
      <TextField
        label="Address"
        name="url"
        type="url"
        inputMode="url"
        autoComplete="off"
        autoFocus
        placeholder="https://example.com"
        value={url}
        error={problem}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setUrl(event.target.value)
          setProblem(undefined)
        }}
      />
    </form>
  )
}
