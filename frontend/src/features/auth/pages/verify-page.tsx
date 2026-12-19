import { useRef, useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import { TextButton, TextLink } from '@/components/ui/text-link'
import { useToast } from '@/components/ui/toast-context'
import { getErrorMessage, isApiError } from '@/lib/api/api-error'
import { useDocumentTitle } from '@/lib/document-title'
import { formatCountdown, secondsUntil, useNow } from '@/lib/use-now'
import { AuthPageFooter, AuthPageHeader } from '../components/auth-page'
import { describeError } from '../form-errors'
import { useResendVerification, useReturnState, useVerifyEmail } from '../hooks'
import {
  clearPendingSignUp,
  loadPendingSignUp,
  savePendingSignUp,
  withNewCode,
} from '../pending-sign-up'
import { checkCode, toCode } from '../validation'

/**
 * The backend's answer once a code has had too many wrong attempts (auth.service.ts). It has
 * no separate error code, so the message is matched; if the wording changes, the page simply
 * shows it under the field like any other wrong-code error.
 */
const CODE_LOCKED_PATTERN = /too many failed attempts/i

/** Why the sign-up cannot continue: it expired on the server, or the account now exists. */
type Ended = 'expired' | 'account-exists'

/** The line under the code field. */
function codeHint(code: string, secondsLeft: number, locked: boolean): string | undefined {
  if (locked) return undefined
  if (secondsLeft === 0) return 'This code has expired. Send a new one below.'
  if (code.length === 6) return 'Check the digits, then press Verify and continue.'
  return `The code expires in ${formatCountdown(secondsLeft)}.`
}

export default function VerifyPage() {
  useDocumentTitle('Verify your email')
  const navigate = useNavigate()
  const returnState = useReturnState()
  const toast = useToast()
  const now = useNow()
  const verify = useVerifyEmail()
  const resend = useResendVerification()
  const codeInput = useRef<HTMLInputElement>(null)

  const [pending, setPending] = useState(loadPendingSignUp)
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState<string>()
  const [formError, setFormError] = useState<string | null>(null)
  const [resendError, setResendError] = useState<string | null>(null)
  const [ended, setEnded] = useState<Ended | null>(null)
  /** Too many wrong codes: this code is refused until a new one is sent. */
  const [locked, setLocked] = useState(false)

  // Nothing to verify on this device: start a sign-up first.
  if (!pending) return <Navigate to="/register" replace state={returnState} />

  const { email, registrationToken } = pending
  const encodedEmail = encodeURIComponent(email)
  const codeSecondsLeft = secondsUntil(pending.codeExpiresAt, now)
  const resendSecondsLeft = secondsUntil(pending.resendAvailableAt, now)

  function endSignUp(reason: Ended) {
    clearPendingSignUp()
    setEnded(reason)
  }

  function submit(value: string) {
    if (!pending || verify.isPending || ended || locked) return
    const problem = checkCode(value)
    setCodeError(problem)
    setFormError(null)
    if (problem) return

    verify.mutate(
      { registrationToken, otp: value },
      {
        onError: (error) => {
          if (!isApiError(error)) {
            setFormError(getErrorMessage(error))
            return
          }
          if (error.status === 404) return endSignUp('expired')
          if (error.status === 409) return endSignUp('account-exists')
          if (error.details.some((detail) => detail.field === 'registrationToken')) {
            // The stored sign-up is unreadable; it cannot be completed.
            return endSignUp('expired')
          }
          if (error.status === 400 && CODE_LOCKED_PATTERN.test(error.message)) {
            // Out of attempts: even the right code is refused now, and the server sends a new
            // one only after this code expires. Switch the form off and count down to then.
            setLocked(true)
            setCodeError(undefined)
            setFormError(null)
            const updated = {
              ...pending,
              resendAvailableAt: Math.max(pending.resendAvailableAt, pending.codeExpiresAt),
            }
            savePendingSignUp(updated)
            setPending(updated)
            return
          }
          if (error.status === 400 || error.status === 429) {
            // Wrong or expired code, or too many requests: say so under the field.
            setCodeError(describeError(error))
            setCode('')
            codeInput.current?.focus()
            return
          }
          setFormError(describeError(error))
        },
      },
    )
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    submit(code)
  }

  function handleCodeChange(value: string) {
    const next = toCode(value)
    setCode(next)
    setCodeError(undefined)
    // Every submission uses up one of the code's few attempts, so a code typed digit by digit
    // waits for the button (a typo in the last digit can still be fixed). Only a code that
    // arrives whole, pasted or filled in from the email/SMS by the device, is sent at once.
    const arrivedWhole = next.length === 6 && next.length - code.length > 1
    if (arrivedWhole) submit(next)
  }

  function handleResend() {
    if (!pending || resend.isPending || resendSecondsLeft > 0 || ended) return
    setResendError(null)

    resend.mutate(registrationToken, {
      onSuccess: (response) => {
        const updated = withNewCode(pending, response)
        savePendingSignUp(updated)
        setPending(updated)
        setCode('')
        setCodeError(undefined)
        setFormError(null)
        setLocked(false)
        toast.success('New code sent', `Check ${email}. Earlier codes no longer work.`)
        // Next frame: the field may still be disabled (locked) until this update renders.
        requestAnimationFrame(() => codeInput.current?.focus())
      },
      onError: (error) => {
        if (isApiError(error) && error.status === 404) return endSignUp('expired')
        if (isApiError(error) && error.retryAfterSeconds !== null) {
          // Rate limited or locked: the countdown on the button shows when to try again.
          const updated = {
            ...pending,
            resendAvailableAt: Date.now() + error.retryAfterSeconds * 1000,
          }
          savePendingSignUp(updated)
          setPending(updated)
        }
        setResendError(getErrorMessage(error))
      },
    })
  }

  function startOver() {
    clearPendingSignUp()
    navigate(`/register?email=${encodedEmail}`, { replace: true, state: returnState })
  }

  return (
    <div className="flex flex-col gap-8">
      <AuthPageHeader eyebrow="One more step" tone="amber" title="Check your email">
        We sent a 6-digit code to <span className="font-medium text-ink-strong">{email}</span>.
        Enter it to finish creating your account.
      </AuthPageHeader>

      {ended === 'expired' && (
        <Notice tone="warning" title="This sign-up has expired">
          Sign-ups that aren't verified within 24 hours are removed.{' '}
          <TextLink to={`/register?email=${encodedEmail}`} replace state={returnState}>
            Register again
          </TextLink>
        </Notice>
      )}

      {ended === 'account-exists' && (
        <Notice tone="info" title="This email already has an account">
          It was probably completed in another tab.{' '}
          <TextLink to={`/login?email=${encodedEmail}`} replace state={returnState}>
            Log in
          </TextLink>
        </Notice>
      )}

      {!ended && (
        <>
          {formError && <Notice tone="error">{formError}</Notice>}

          {locked && (
            <Notice tone="warning" title="Too many wrong codes">
              For your security this code no longer works.{' '}
              {resendSecondsLeft > 0
                ? `You can get a new code in ${formatCountdown(resendSecondsLeft)}.`
                : 'Send yourself a new code below.'}
            </Notice>
          )}

          <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
            <TextField
              ref={codeInput}
              label="Verification code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              spellCheck={false}
              disabled={locked}
              value={code}
              error={codeError}
              hint={codeHint(code, codeSecondsLeft, locked)}
              inputClassName="h-12 text-center font-mono text-heading tracking-[0.5em]"
              onChange={(event) => handleCodeChange(event.target.value)}
            />
            <Button
              type="submit"
              size="lg"
              loading={verify.isPending}
              disabled={locked}
              className="w-full"
            >
              Verify and continue
            </Button>
          </form>

          <div className="flex flex-col items-start gap-1.5 text-ui text-ink-muted">
            <p>Didn't get it? Check your spam folder, or</p>
            <TextButton
              onClick={handleResend}
              disabled={resend.isPending || resendSecondsLeft > 0}
            >
              {resend.isPending
                ? 'Sending a new code…'
                : resendSecondsLeft > 0
                  ? `Send a new code in ${formatCountdown(resendSecondsLeft)}`
                  : 'Send a new code'}
            </TextButton>
            {resendError && (
              <p role="alert" className="text-small text-coral-deep">
                {resendError}
              </p>
            )}
          </div>
        </>
      )}

      <AuthPageFooter>
        Wrong email address? <TextButton onClick={startOver}>Start over</TextButton>
      </AuthPageFooter>
    </div>
  )
}
