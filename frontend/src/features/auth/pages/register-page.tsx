import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import { PasswordField } from '@/components/ui/password-field'
import { TextLink } from '@/components/ui/text-link'
import { isApiError } from '@/lib/api/api-error'
import { useDocumentTitle } from '@/lib/document-title'
import { AuthPageFooter, AuthPageHeader } from '../components/auth-page'
import { describeError, isFieldValidationError, serverFieldErrors } from '../form-errors'
import { useRegister, useReturnState } from '../hooks'
import {
  loadPendingSignUp,
  pendingSignUpFromRegistration,
  savePendingSignUp,
} from '../pending-sign-up'
import {
  checkEmail,
  checkName,
  checkNewPassword,
  hasErrors,
  normalizeEmail,
  type FormErrors,
} from '../validation'

type Field = 'name' | 'email' | 'password'

export default function RegisterPage() {
  useDocumentTitle('Create your account')
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const returnState = useReturnState()
  const register = useRegister()

  // A sign-up started earlier on this device and not yet verified.
  const [pending] = useState(loadPendingSignUp)
  const [name, setName] = useState('')
  const [email, setEmail] = useState(() => searchParams.get('email') ?? '')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<FormErrors<Field>>({})

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (register.isPending) return

    const found: FormErrors<Field> = {
      name: checkName(name),
      email: checkEmail(email),
      password: checkNewPassword(password),
    }
    setErrors(found)
    if (hasErrors(found)) return

    register.mutate(
      { email: normalizeEmail(email), password, name: name.trim() || undefined },
      {
        onSuccess: (response) => {
          savePendingSignUp(pendingSignUpFromRegistration(response))
          navigate('/verify', { state: returnState })
        },
        onError: (error) => {
          setErrors(
            serverFieldErrors(error, { name: 'name', email: 'email', password: 'password' }),
          )
        },
      },
    )
  }

  const typedEmail = normalizeEmail(email)
  const loginLink = `/login${typedEmail ? `?email=${encodeURIComponent(typedEmail)}` : ''}`
  const error = register.error
  const accountExists = isApiError(error) && error.status === 409
  // "A code was just sent to this email": the visitor most likely registered a moment ago.
  const codeJustSent = isApiError(error) && error.status === 429 && pending?.email === typedEmail

  return (
    <div className="flex flex-col gap-8">
      <AuthPageHeader eyebrow="Get started" tone="cyan" title="Create your account">
        Write and edit documents together, in real time.
      </AuthPageHeader>

      {pending && !error && (
        <Notice tone="info" title="You have a sign-up in progress">
          We sent a code to {pending.email}.{' '}
          <TextLink to="/verify" state={returnState}>
            Enter the code
          </TextLink>
        </Notice>
      )}

      {error && !isFieldValidationError(error) && (
        <Notice tone="error">
          {describeError(error)}
          {accountExists && (
            <>
              {' '}
              <TextLink to={loginLink} state={returnState}>
                Log in instead
              </TextLink>
            </>
          )}
          {codeJustSent && (
            <>
              {' '}
              <TextLink to="/verify" state={returnState}>
                Enter the code
              </TextLink>
            </>
          )}
        </Notice>
      )}

      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
        <TextField
          label="Name"
          name="name"
          autoComplete="name"
          autoFocus
          hint="Optional. Shown to people you work with."
          maxLength={50}
          value={name}
          error={errors.name}
          onChange={(event) => {
            setName(event.target.value)
            setErrors((current) => ({ ...current, name: undefined }))
          }}
        />
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          error={errors.email}
          onChange={(event) => {
            setEmail(event.target.value)
            setErrors((current) => ({ ...current, email: undefined }))
          }}
        />
        <PasswordField
          label="Password"
          name="password"
          autoComplete="new-password"
          hint="At least 8 characters."
          value={password}
          error={errors.password}
          onChange={(event) => {
            setPassword(event.target.value)
            setErrors((current) => ({ ...current, password: undefined }))
          }}
        />
        <Button type="submit" size="lg" loading={register.isPending} className="mt-1 w-full">
          Create account
        </Button>
        <p className="text-caption text-ink-faint">
          We'll email you a 6-digit code. Your account is created once you enter it.
        </p>
      </form>

      <AuthPageFooter>
        Already have an account?{' '}
        <TextLink to={loginLink} state={returnState}>
          Log in
        </TextLink>
      </AuthPageFooter>
    </div>
  )
}
