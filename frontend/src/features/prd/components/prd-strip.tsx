import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { CheckIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Notice } from '@/components/ui/notice'
import { QueryError } from '@/components/ui/query-error'
import { Tag } from '@/components/ui/tag'
import { useToast } from '@/components/ui/toast-context'
import type { Tone } from '@/components/ui/tone'
import { useOpenThreads } from '@/features/comments/queries'
import { PANEL_PARAM, VERSION_PARAM } from '@/features/documents/panels'
import { useMembers } from '@/features/members/queries'
import { cn } from '@/lib/cn'
import { formatShortDate } from '@/lib/format'
import { usePrdAction, usePrdDetails } from '../hooks'
import type { PrdDetails, PrdPerson } from '../types'

interface PrdStripProps {
  workspaceId: string
  documentId: string
  /** Your permission allows editing: owner, target date, sending for review. */
  canEdit: boolean
  /** You are a workspace owner or admin: approving. The server checks it too. */
  canApprove: boolean
}

const personName = (person: PrdPerson | null) => person?.name ?? person?.email ?? 'Deleted account'

function describeStatus({ approval, reviewRequest }: PrdDetails): {
  label: string
  tone: Tone
  detail: string
} {
  const request =
    reviewRequest &&
    `${personName(reviewRequest.by)} asked for a review on ${formatShortDate(reviewRequest.at)}`
  if (approval) {
    const approved = `${personName(approval.by)} approved it on ${formatShortDate(approval.at)}`
    return approval.editedSince
      ? {
          label: 'Approved, edited since',
          tone: 'amber',
          detail: request ? `${approved} · ${request}` : approved,
        }
      : { label: 'Approved', tone: 'cyan', detail: approved }
  }
  if (request) return { label: 'In review', tone: 'sky', detail: request }
  return { label: 'Draft', tone: 'grey', detail: 'Not approved yet' }
}

/** Above a PRD's text: where its approval stands, who is responsible and when it is due. */
export function PrdStrip({ workspaceId, documentId, canEdit, canApprove }: PrdStripProps) {
  const query = usePrdDetails(workspaceId, documentId)
  const action = usePrdAction(workspaceId, documentId)
  const toast = useToast()
  const [confirming, setConfirming] = useState<'approve' | 'removeApproval' | null>(null)
  const details = query.data

  if (!details) {
    if (query.isError) {
      return (
        <QueryError
          what="the PRD's status"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      )
    }
    // As tall as the strip, so the text below doesn't jump when it arrives.
    return <div aria-hidden="true" className="h-26 rounded-card border border-line-soft bg-canvas" />
  }

  const { approval, reviewRequest } = details
  const status = describeStatus(details)
  const upToDate = approval !== null && !approval.editedSince
  const busy = action.isPending

  function confirm(kind: 'approve' | 'removeApproval') {
    action.mutate(
      { kind },
      {
        onSuccess: () =>
          toast.success(kind === 'approve' ? 'PRD approved' : 'Approval removed'),
        onSettled: () => setConfirming(null),
      },
    )
  }

  return (
    <section
      aria-label="PRD status"
      className="flex flex-col gap-3 rounded-card border border-line-soft bg-canvas px-4 py-3"
    >
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
        <Tag tone={status.tone} dot>
          {status.label}
        </Tag>
        <p className="min-w-0 flex-1 text-small text-ink-muted">
          {status.detail}
          {approval && (
            <>
              {' · '}
              <Link
                to={`?${new URLSearchParams({
                  [PANEL_PARAM]: 'versions',
                  [VERSION_PARAM]: String(approval.versionNumber),
                })}`}
                className="font-medium text-sky-deep hover:underline"
              >
                See approved version
              </Link>
            </>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-1">
          {canApprove && approval && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setConfirming('removeApproval')}
            >
              Remove approval
            </Button>
          )}
          {canEdit && reviewRequest && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => action.mutate({ kind: 'withdrawReview' })}
            >
              Withdraw review
            </Button>
          )}
          {canEdit && !reviewRequest && !upToDate && (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() =>
                action.mutate(
                  { kind: 'requestReview' },
                  {
                    onSuccess: () =>
                      toast.success('Sent for review', 'Workspace owners and admins can approve it.'),
                  },
                )
              }
            >
              Send for review
            </Button>
          )}
          {canApprove && !upToDate && (
            <Button
              size="sm"
              icon={<CheckIcon className="size-4" />}
              disabled={busy}
              onClick={() => setConfirming('approve')}
            >
              {approval ? 'Approve again' : 'Approve'}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line-soft pt-3">
        <OwnerField
          workspaceId={workspaceId}
          owner={details.owner}
          canEdit={canEdit}
          disabled={busy}
          onChange={(ownerId) => action.mutate({ kind: 'update', changes: { ownerId } })}
        />
        <TargetDateField
          value={details.targetDate}
          canEdit={canEdit}
          disabled={busy}
          onChange={(targetDate) => action.mutate({ kind: 'update', changes: { targetDate } })}
        />
      </div>

      <ConfirmDialog
        open={confirming === 'approve'}
        onClose={() => setConfirming(null)}
        onConfirm={() => confirm('approve')}
        title="Approve this PRD?"
        description="The text as it is now is saved in the version history as the approved version. People can still edit the PRD; it then shows as edited since the approval."
        confirmLabel="Approve"
        pending={busy}
      >
        <UnresolvedComments workspaceId={workspaceId} documentId={documentId} />
      </ConfirmDialog>

      <ConfirmDialog
        open={confirming === 'removeApproval'}
        onClose={() => setConfirming(null)}
        onConfirm={() => confirm('removeApproval')}
        title="Remove the approval?"
        description="The PRD is no longer approved for anyone. The approved version stays in the version history."
        confirmLabel="Remove approval"
        tone="danger"
        pending={busy}
      />
    </section>
  )
}

/** A reminder before approving; it never stops you. */
function UnresolvedComments({
  workspaceId,
  documentId,
}: {
  workspaceId: string
  documentId: string
}) {
  const open = useOpenThreads(workspaceId, documentId).data
  const count = open?.threads.length ?? 0
  if (count === 0) return null
  return (
    <Notice tone="warning">
      {count === 1
        ? '1 comment is not resolved yet.'
        : `${count}${open?.hasMore ? '+' : ''} comments are not resolved yet.`}
    </Notice>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 items-center gap-2 text-small text-ink-muted">
      {label}
      {children}
    </label>
  )
}

const controlStyles =
  'h-8 rounded-field bg-canvas text-small text-ink-strong ring-1 ring-inset ring-line hover:ring-line-strong focus-visible:ring-sky disabled:opacity-60'

const valueStyles = 'truncate font-medium text-ink-strong'

interface OwnerFieldProps {
  workspaceId: string
  owner: PrdPerson | null
  canEdit: boolean
  disabled: boolean
  onChange: (ownerId: string | null) => void
}

/** Who is responsible for the PRD. It gives them no extra rights. */
function OwnerField({ workspaceId, owner, canEdit, disabled, onChange }: OwnerFieldProps) {
  const members = useMembers(workspaceId).data
  if (!canEdit) {
    return (
      <p className="flex min-w-0 items-center gap-2 text-small text-ink-muted">
        Owner <span className={valueStyles}>{owner ? personName(owner) : 'Nobody'}</span>
      </p>
    )
  }

  // Until the member list arrives, the owner is the only choice known.
  const people: PrdPerson[] =
    members?.map(({ userId, name, email }) => ({ id: userId, name, email })) ??
    (owner ? [owner] : [])

  return (
    <Field label="Owner">
      <select
        value={owner?.id ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value || null)}
        className={cn(controlStyles, 'max-w-56 pr-8 pl-2.5')}
      >
        <option value="">Nobody</option>
        {people.map((person) => (
          <option key={person.id} value={person.id}>
            {personName(person)}
          </option>
        ))}
      </select>
    </Field>
  )
}

interface TargetDateFieldProps {
  /** YYYY-MM-DD. */
  value: string | null
  canEdit: boolean
  disabled: boolean
  onChange: (targetDate: string | null) => void
}

function TargetDateField({ value, canEdit, disabled, onChange }: TargetDateFieldProps) {
  // What is being typed; saved when you leave the field (half-typed dates are never sent).
  const [draft, setDraft] = useState<string | null>(null)

  if (!canEdit) {
    return (
      <p className="flex items-center gap-2 text-small text-ink-muted">
        Target date{' '}
        <span className={valueStyles}>
          {/* Read as a local date: "2027-01-31" alone is midnight UTC, the 30th in America. */}
          {value ? formatShortDate(`${value}T00:00:00`) : 'Not set'}
        </span>
      </p>
    )
  }

  return (
    <Field label="Target date">
      <input
        type="date"
        min="2000-01-01"
        max="2100-12-31"
        value={draft ?? value ?? ''}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        onBlur={(event) => {
          const next = event.target.value || null
          setDraft(null)
          if (event.target.validity.valid && next !== value) onChange(next)
        }}
        className={cn(controlStyles, 'px-2.5')}
      />
    </Field>
  )
}
