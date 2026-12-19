import { useState, type FormEvent } from 'react'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import {
  describeError,
  isFieldValidationError,
  serverFieldErrors,
} from '@/features/auth/form-errors'
import type { CurrentUser } from '@/features/auth/types'
import { checkProfileName } from '@/features/auth/validation'
import { formatDate } from '@/lib/format'
import { useUpdateProfile } from '../hooks'

/**
 * Name (editable), email (read-only) and join date. The page re-creates this form whenever the
 * saved name changes (here or in another tab), so it always starts from the current value.
 */
export function ProfileForm({ user }: { user: CurrentUser }) {
  const updateProfile = useUpdateProfile()
  const savedName = user.name ?? ''
  const [name, setName] = useState(savedName)
  const [nameError, setNameError] = useState<string>()

  const changed = name.trim() !== savedName
  const joined = formatDate(user.createdAt)
  const error = updateProfile.error

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (updateProfile.isPending || !changed) return

    const problem = checkProfileName(name)
    setNameError(problem)
    if (problem) return

    updateProfile.mutate(
      { name: name.trim() },
      { onError: (failure) => setNameError(serverFieldErrors(failure, { name: 'name' }).name) },
    )
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <Avatar id={user.id} name={name.trim() || user.name} email={user.email} size="lg" />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-ui font-medium text-ink-strong">
            {name.trim() || user.email}
          </span>
          {joined && <span className="text-caption text-ink-muted">Joined {joined}</span>}
        </div>
      </div>

      {error && !isFieldValidationError(error) && (
        <Notice tone="error">{describeError(error)}</Notice>
      )}

      <TextField
        label="Name"
        name="name"
        autoComplete="name"
        maxLength={50}
        hint="Shown to people you work with: on comments, in chat and next to your cursor."
        value={name}
        error={nameError}
        onChange={(event) => {
          setName(event.target.value)
          setNameError(undefined)
        }}
      />

      <TextField
        label="Email"
        type="email"
        name="email"
        value={user.email}
        readOnly
        disabled
        hint="Your email is your login and can't be changed."
      />

      <div className="flex items-center gap-3">
        <Button type="submit" loading={updateProfile.isPending} disabled={!changed}>
          Save changes
        </Button>
        {changed && (
          <Button
            variant="ghost"
            disabled={updateProfile.isPending}
            onClick={() => {
              setName(savedName)
              setNameError(undefined)
              updateProfile.reset()
            }}
          >
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}
