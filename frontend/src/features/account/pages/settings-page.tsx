import { LogOutIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Eyebrow } from '@/components/ui/eyebrow'
import { SettingsSection } from '@/components/ui/settings-section'
import { useLogout } from '@/features/auth/hooks'
import { useCurrentUser } from '@/features/auth/session'
import { useDocumentTitle } from '@/lib/document-title'
import { PasswordForm } from '../components/password-form'
import { ProfileForm } from '../components/profile-form'

/** /settings: the signed-in user's profile and password. */
export default function SettingsPage() {
  const user = useCurrentUser()
  const logout = useLogout()
  useDocumentTitle('Account settings')

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-8">
      <div className="flex flex-col gap-2">
        <Eyebrow tone="sky">Settings</Eyebrow>
        <h1 className="text-title">Your account</h1>
      </div>

      <SettingsSection
        title="Profile"
        description="How you appear to the people you share workspaces and documents with."
      >
        {/* Keyed by the saved name: a save here or in another tab starts the form afresh. */}
        <ProfileForm key={user.name ?? ''} user={user} />
      </SettingsSection>

      <SettingsSection
        title="Password"
        description="Use at least 8 characters. You'll need to log in again afterwards."
      >
        <PasswordForm email={user.email} />
      </SettingsSection>

      <SettingsSection
        title="Log out"
        description="End your session in this browser. Other devices stay logged in."
      >
        <div className="flex flex-col items-start gap-3">
          <p className="text-body text-ink-muted">
            Logged in as <span className="font-medium text-ink-strong">{user.email}</span>.
          </p>
          <Button
            variant="secondary"
            icon={<LogOutIcon className="size-4" />}
            loading={logout.isPending}
            onClick={() => logout.mutate()}
          >
            Log out
          </Button>
        </div>
      </SettingsSection>
    </div>
  )
}
