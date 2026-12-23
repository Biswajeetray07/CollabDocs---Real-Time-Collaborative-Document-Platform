import { useState, type ReactNode } from 'react'
import { PlusIcon, SearchIcon } from '@/components/icons'
import { Logo } from '@/components/layout/logo'
import { Avatar } from '@/components/ui/avatar'
import { Button, IconButton } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { Eyebrow } from '@/components/ui/eyebrow'
import { TextField } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Spinner } from '@/components/ui/spinner'
import { Tag } from '@/components/ui/tag'
import { useToast } from '@/components/ui/toast-context'

/**
 * Development-only gallery of the design tokens and UI kit (route /dev/ui, never in production
 * builds). Use it to review the look before it is used across real screens.
 */
export default function UiGalleryPage() {
  const toast = useToast()
  const [dialogOpen, setDialogOpen] = useState(false)

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-14 px-6 py-10">
      <header className="flex flex-col gap-4">
        <Logo />
        <Eyebrow tone="amber">Development only</Eyebrow>
        <h1 className="text-display">Design system</h1>
        <p className="max-w-2xl text-body text-ink-muted">
          Tokens and components every CollabDocs screen is built from. Cabinet Grotesk for
          headings, Switzer for text, IBM Plex Mono for code; white paper on a pale desk, teal
          green for what you can act on, coral for the brand's own marks.
        </p>
      </header>

      <Section title="Colours" eyebrow="Tokens">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {SWATCHES.map(([name, className]) => (
            <div key={name} className="flex flex-col gap-2">
              <div className={`h-14 rounded-card ring-1 ring-line-soft ring-inset ${className}`} />
              <span className="font-mono text-caption text-ink-muted">{name}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Type" eyebrow="Tokens">
        <div className="flex flex-col gap-4">
          <p className="font-display text-display font-bold text-ink-strong">
            Display 32, Cabinet Grotesk
          </p>
          <p className="font-display text-title font-bold text-ink-strong">
            Title 28, Cabinet Grotesk
          </p>
          <p className="font-display text-heading font-bold text-ink-strong">
            Heading 20, Cabinet Grotesk
          </p>
          <p className="font-display text-subheading font-bold text-ink-strong">
            Subheading 18, Cabinet Grotesk
          </p>
          <p className="max-w-2xl text-body-lg text-ink">
            Body large 16, Switzer. Document text uses this size with a tall line height, so long
            pages stay comfortable to read while several people edit them at once.
          </p>
          <p className="text-body text-ink-muted">Body 15: descriptions and helper copy</p>
          <p className="text-ui text-ink">UI 14: buttons, inputs, menus, lists</p>
          <p className="text-small font-medium text-ink-muted">Small 13: labels and details</p>
          <p className="font-mono text-caption text-ink-muted">Mono 13: code and numbers, v12</p>
        </div>
      </Section>

      <Section title="Buttons" eyebrow="Components">
        <div className="flex flex-col gap-4">
          <Row>
            <Button>Create workspace</Button>
            <Button variant="secondary">Invite people</Button>
            <Button variant="ghost">Cancel</Button>
            <Button variant="danger">Delete workspace</Button>
          </Row>
          <Row>
            <Button size="sm" icon={<PlusIcon className="size-4" />}>
              New document
            </Button>
            <Button size="lg">Large</Button>
            <Button loading>Saving</Button>
            <Button disabled>Disabled</Button>
            <IconButton label="Search">
              <SearchIcon className="size-4" />
            </IconButton>
            <IconButton label="Add" variant="secondary">
              <PlusIcon className="size-4" />
            </IconButton>
          </Row>
        </div>
      </Section>

      <Section title="Fields" eyebrow="Components">
        <Card className="grid max-w-xl gap-5 p-6">
          <TextField label="Email" type="email" placeholder="you@example.com" autoComplete="off" />
          <TextField
            label="Password"
            type="password"
            hint="At least 8 characters."
            labelAction={
              <a href="#" className="text-small text-ink-muted hover:text-ink-strong">
                Forgot password?
              </a>
            }
          />
          <TextField label="Workspace name" defaultValue="" error="Name cannot be empty" />
          <TextField label="Disabled" disabled defaultValue="Read only" />
        </Card>
      </Section>

      <Section title="Tags, labels and people" eyebrow="Components">
        <div className="flex flex-col gap-5">
          <Row>
            <Tag tone="amber">Owner</Tag>
            <Tag tone="coral">Admin</Tag>
            <Tag tone="cyan">Editor</Tag>
            <Tag tone="grey">Viewer</Tag>
            <Tag tone="sky">Commenter</Tag>
            <Tag tone="cyan" dot>
              Live
            </Tag>
            <Tag tone="amber" dot>
              Pending
            </Tag>
          </Row>
          <Row>
            <Eyebrow tone="cyan">Recent</Eyebrow>
            <Eyebrow tone="amber">Members</Eyebrow>
            <Eyebrow tone="coral">Danger zone</Eyebrow>
            <Eyebrow>Activity</Eyebrow>
          </Row>
          <Row>
            <Avatar id="u-1" name="Asha Verma" size="lg" />
            <Avatar id="u-2" name="Rohan Das" />
            <Avatar id="u-3" name={null} email="kiran@example.com" />
            <Avatar id="u-4" name="Meera" size="sm" />
            <Avatar id="u-5" name="Dev Patel" size="sm" />
            <span className="ml-2 inline-flex items-center gap-2 text-small text-ink-muted">
              Press <Kbd>⌘K</Kbd> to search
            </span>
          </Row>
        </div>
      </Section>

      <Section title="Containers and feedback" eyebrow="Components">
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="flex flex-col gap-2 p-6">
            <Eyebrow tone="cyan">Card</Eyebrow>
            <h3 className="text-heading">Product roadmap</h3>
            <p className="text-body text-ink-muted">
              White sheet, thin edge, 8px corners, no shadow.
            </p>
            <p className="text-caption text-ink-faint">Edited 3 min ago</p>
          </Card>
          <EmptyState
            icon={<PlusIcon className="size-5" />}
            title="No documents yet"
            description="Create the first document in this folder."
            action={<Button size="sm">New document</Button>}
          />
        </div>
        <Row>
          <Button variant="secondary" onClick={() => setDialogOpen(true)}>
            Open dialog
          </Button>
          <Button variant="secondary" onClick={() => toast.success('Workspace created')}>
            Success toast
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast.error('Could not save', 'You are offline. Changes will retry.')}
          >
            Error toast
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast.show({ title: 'Asha joined the document' })}
          >
            Info toast
          </Button>
          <span className="inline-flex items-center gap-2 text-small text-ink-muted">
            <Spinner /> Loading
          </span>
        </Row>
      </Section>

      <Dialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title="Delete this workspace?"
        description="All folders, documents, comments and chat in it are deleted for everyone. This can't be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => setDialogOpen(false)}>
              Delete workspace
            </Button>
          </>
        }
      >
        <TextField label="Type the workspace name to confirm" placeholder="Product team" />
      </Dialog>
    </div>
  )
}

const SWATCHES: ReadonlyArray<readonly [string, string]> = [
  ['canvas', 'bg-canvas'],
  ['surface-soft', 'bg-surface-soft'],
  ['surface-mist', 'bg-surface-mist'],
  ['line', 'bg-line'],
  ['ink-strong', 'bg-ink-strong'],
  ['ink', 'bg-ink'],
  ['ink-muted', 'bg-ink-muted'],
  ['primary', 'bg-primary'],
  ['cyan', 'bg-cyan'],
  ['cyan-wash', 'bg-cyan-wash'],
  ['amber', 'bg-amber'],
  ['amber-wash', 'bg-amber-wash'],
  ['coral', 'bg-coral'],
  ['coral-wash', 'bg-coral-wash'],
  ['sky', 'bg-sky'],
  ['sky-wash', 'bg-sky-wash'],
]

function Section({
  title,
  eyebrow,
  children,
}: {
  title: string
  eyebrow: string
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-5 border-t border-line-soft pt-8">
      <div className="flex flex-col gap-1.5">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h2 className="text-heading">{title}</h2>
      </div>
      {children}
    </section>
  )
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>
}
