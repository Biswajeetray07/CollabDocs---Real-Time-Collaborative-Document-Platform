import { useId, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'

interface NameDialogProps {
  open: boolean
  onClose: () => void
  title: string
  label: string
  submitLabel: string
  initialName?: string
  pending: boolean
  /** The server's answer to the last attempt. */
  error?: string | null
  /** Returns a message when the name is not acceptable (checked before sending). */
  validate: (name: string) => string | undefined
  onSubmit: (name: string) => void
}

/** Asks for one name: new folder, rename folder, rename document. */
export function NameDialog(props: NameDialogProps) {
  const formId = useId()
  const { open, onClose, title, submitLabel, pending } = props

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {submitLabel}
          </Button>
        </>
      }
    >
      {/* Mounted only while open: each opening starts from initialName. */}
      <NameForm id={formId} {...props} />
    </Dialog>
  )
}

function NameForm({
  id,
  label,
  initialName = '',
  pending,
  error,
  validate,
  onSubmit,
}: NameDialogProps & { id: string }) {
  const [name, setName] = useState(initialName)
  const [problem, setProblem] = useState<string>()

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const found = validate(name)
    setProblem(found)
    if (!found) onSubmit(name.trim())
  }

  return (
    <form id={id} noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
      {error && <Notice tone="error">{error}</Notice>}
      <TextField
        label={label}
        name="name"
        autoComplete="off"
        autoFocus
        maxLength={100}
        value={name}
        error={problem}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setName(event.target.value)
          setProblem(undefined)
        }}
      />
    </form>
  )
}
