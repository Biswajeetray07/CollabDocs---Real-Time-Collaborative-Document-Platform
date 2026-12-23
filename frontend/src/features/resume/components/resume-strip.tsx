import { useState } from 'react'
import type { Editor, JSONContent } from '@tiptap/react'
import { Button } from '@/components/ui/button'
import { QueryError } from '@/components/ui/query-error'
import { SavedField } from '@/components/ui/saved-field'
import { TagsField } from '@/components/ui/tags-field'
import { useToast } from '@/components/ui/toast-context'
import { cleanUrl } from '@/features/editor/clean-url'
import type { PaperIssue } from '@/features/paper/check-paper'
import { CheckDialog } from '@/features/paper/components/check-dialog'
import { checkResume } from '../check-resume'
import { DESIGNS, PAPER_SIZES } from '../designs'
import { useUpdateResume, type useResumeDetails } from '../hooks'
import { shortLink } from '../links'
import { MAX_LINKS, RESUME_LIMITS, type ResumeDetails } from '../types'
import { Choice } from './choice'
import { CustomiseDesign } from './customise-design'

interface ResumeStripProps {
  workspaceId: string
  documentId: string
  /** The resume's details, loaded by the editor (which shows and exports its pages). */
  query: ReturnType<typeof useResumeDetails>
  editor: Editor
  /** Lays the text out on its pages; missing until the details have loaded. */
  makePages?: (content: JSONContent) => Promise<HTMLElement[]>
  canEdit: boolean
  /** The pages are shown in place of the text. */
  showsPages: boolean
}

const FIELDS = [
  { field: 'fullName', label: 'Name', example: 'Asha Rao', wide: true },
  { field: 'headline', label: 'Headline', example: 'Backend engineer', wide: true },
  { field: 'email', label: 'Email', example: 'asha@example.com', type: 'email' },
  { field: 'phone', label: 'Phone', example: '+91 98765 43210', type: 'tel' },
  { field: 'city', label: 'City', example: 'Pune, India' },
] as const

/** Above a resume's text: how it looks, whose it is and how to reach them. */
export function ResumeStrip({
  workspaceId,
  documentId,
  query,
  editor,
  makePages,
  canEdit,
  showsPages,
}: ResumeStripProps) {
  const update = useUpdateResume(workspaceId, documentId)
  const toast = useToast()
  const [customising, setCustomising] = useState(false)
  const [issues, setIssues] = useState<PaperIssue[] | null>(null)

  const details = query.data
  if (!details) {
    if (query.isError) {
      return (
        <QueryError
          what="the design and contact details"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      )
    }
    // About as tall as what comes here, so the text below doesn't jump when it arrives.
    return <div aria-hidden="true" className="h-64" />
  }

  /** They are typed and shown without "https://", and saved as whole addresses. */
  function saveLinks(shown: string[]) {
    const links: string[] = []
    for (const link of shown) {
      const known = details?.links.find((saved) => shortLink(saved) === link)
      const url = known ?? cleanUrl(link)
      if (url && /^https?:/.test(url) && url.length <= RESUME_LIMITS.link) links.push(url)
      else toast.error("That isn't a web address", 'Type it like github.com/your-name.')
    }
    if (links.join() !== details?.links.join()) update.mutate({ links })
  }

  async function check() {
    if (!details || !makePages) return
    const content = editor.getJSON()
    const pages = await makePages(content)
    setIssues(checkResume(content, details, pages.length))
  }

  return (
    // An open band between the title and the sheet, like every type's.
    <section aria-label="Design and contact details" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3 border-b border-line pb-3">
        <Choice
          label="Design"
          value={details.design}
          options={Object.entries(DESIGNS).map(([design, { label }]) => [design, label])}
          canEdit={canEdit}
          onChange={(design) => update.mutate({ design: design as ResumeDetails['design'] })}
        />
        <Choice
          label="Paper"
          value={details.paperSize}
          options={Object.entries(PAPER_SIZES)}
          canEdit={canEdit}
          onChange={(size) => update.mutate({ paperSize: size as ResumeDetails['paperSize'] })}
        />
        {canEdit && (
          <Button
            variant="secondary"
            size="sm"
            aria-expanded={customising}
            onClick={() => setCustomising(!customising)}
          >
            Customise
          </Button>
        )}
        <p className="flex min-h-8 min-w-0 flex-1 basis-48 items-center text-small text-ink-muted">
          {`${DESIGNS[details.design].usedFor}. See it in Page view.`}
        </p>
      </div>
      {canEdit && customising && (
        <CustomiseDesign details={details} onChange={(style) => update.mutate({ style })} />
      )}
      <div className="grid gap-3 sm:grid-cols-6">
        {FIELDS.map(({ field, label, example, ...options }) => (
          <SavedField
            key={field}
            label={label}
            example={example}
            type={'type' in options ? options.type : undefined}
            className={'wide' in options ? 'sm:col-span-3' : 'sm:col-span-2'}
            value={details[field]}
            maxLength={RESUME_LIMITS[field]}
            canEdit={canEdit}
            onSave={(value) => update.mutateAsync({ [field]: value })}
          />
        ))}
      </div>
      <TagsField
        label="Links"
        itemName="link"
        tags={details.links.map(shortLink)}
        max={MAX_LINKS}
        maxLength={RESUME_LIMITS.link}
        canEdit={canEdit}
        onChange={saveLinks}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-64 text-small text-ink-muted">
          These are printed at the top of the resume. They are never sent to the assistant.
        </p>
        <Button variant="secondary" size="sm" onClick={() => void check()}>
          Check resume
        </Button>
      </div>
      <CheckDialog
        title="Check resume"
        issues={issues}
        onClose={() => setIssues(null)}
        editor={editor}
        canShow={!showsPages}
      />
    </section>
  )
}
