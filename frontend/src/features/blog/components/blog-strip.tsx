import { useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { EyeIcon } from '@/components/icons'
import { bandRow, factStyles, factValue } from '@/components/ui/band-styles'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { QueryError } from '@/components/ui/query-error'
import { TagsField } from '@/components/ui/tags-field'
import { cn } from '@/lib/cn'
import { useBlogDetails, useUpdateBlog } from '../hooks'
import { countWords, readingTime } from '../post-length'
import { MAX_SUMMARY_LENGTH, MAX_TAG_LENGTH, MAX_TAGS } from '../types'
import { BlogPreview } from './blog-preview'
import { PublishActions, PublishMark, PublishStatus } from './publish-bar'

interface BlogStripProps {
  workspaceId: string
  documentId: string
  /** The post's title. */
  name: string
  editor: Editor
  canEdit: boolean
  /** You are a workspace owner or admin. */
  canPublish: boolean
}

/**
 * Above a blog post's text, in an open band like every type's: whether it is public and how
 * long it is, then its summary and tags, and the buttons to preview and publish it.
 */
export function BlogStrip({
  workspaceId,
  documentId,
  name,
  editor,
  canEdit,
  canPublish,
}: BlogStripProps) {
  const query = useBlogDetails(workspaceId, documentId)
  const update = useUpdateBlog(workspaceId, documentId)
  const words = useEditorState({ editor, selector: ({ editor }) => countWords(editor.state.doc) })
  const [previewing, setPreviewing] = useState(false)
  const details = query.data

  return (
    <section aria-label="Blog post details" className="flex flex-col gap-3">
      {details ? (
        <>
          <div className={bandRow}>
            <PublishStatus details={details} />
            <div className={factStyles}>
              Length
              <p className={factValue}>
                {words === 1 ? '1 word' : `${words.toLocaleString()} words`}
                {words > 0 && `, ${readingTime(words)}`}
              </p>
            </div>
            <PublishMark details={details} />
          </div>
          <SummaryField
            workspaceId={workspaceId}
            documentId={documentId}
            summary={details.summary}
            canEdit={canEdit}
          />
          <TagsField
            label="Tags"
            itemName="tag"
            tags={details.tags}
            max={MAX_TAGS}
            maxLength={MAX_TAG_LENGTH}
            canEdit={canEdit}
            onChange={(tags) => update.mutate({ tags })}
          />
        </>
      ) : query.isError ? (
        <QueryError
          what="the summary and tags"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        // About as tall as what comes here, so the text below doesn't jump when it arrives.
        <div aria-hidden="true" className="h-48" />
      )}

      <div className="flex flex-wrap items-center justify-end gap-1">
        <Button
          variant="secondary"
          size="sm"
          icon={<EyeIcon className="size-4" />}
          onClick={() => setPreviewing(true)}
        >
          Preview
        </Button>
        {details && (
          <PublishActions
            workspaceId={workspaceId}
            documentId={documentId}
            details={details}
            empty={words === 0}
            canEdit={canEdit}
            canPublish={canPublish}
          />
        )}
      </div>

      <Dialog
        open={previewing}
        onClose={() => setPreviewing(false)}
        title="Preview"
        description="How readers will see this post."
        size="xl"
      >
        <BlogPreview editor={editor} name={name} details={details} words={words} />
      </Dialog>
    </section>
  )
}

interface SummaryFieldProps {
  workspaceId: string
  documentId: string
  summary: string
  canEdit: boolean
}

/** Saved when you leave the field or press Enter. */
function SummaryField({ workspaceId, documentId, summary, canEdit }: SummaryFieldProps) {
  const update = useUpdateBlog(workspaceId, documentId)
  // What is being typed. Kept until it is saved, so a failed save loses nothing.
  const [draft, setDraft] = useState<string | null>(null)

  if (!canEdit) {
    return (
      <div className={factStyles}>
        Summary
        <p className={cn('text-body font-normal', summary ? 'text-ink-strong' : 'text-ink-muted')}>
          {summary || 'No summary yet'}
        </p>
      </div>
    )
  }

  function save() {
    if (draft === null) return
    const next = draft.replace(/\s+/g, ' ').trim()
    if (next === summary) {
      setDraft(null)
      return
    }
    update.mutateAsync({ summary: next }).then(
      // Unless more was typed meanwhile.
      () => setDraft((current) => (current === draft ? null : current)),
      () => {}, // the hook says what went wrong
    )
  }

  return (
    <label className={factStyles}>
      <span className="flex justify-between">
        Summary
        {draft !== null && (
          <span className="font-normal text-ink-faint">
            {draft.length} of {MAX_SUMMARY_LENGTH}
          </span>
        )}
      </span>
      <textarea
        value={draft ?? summary}
        rows={2}
        maxLength={MAX_SUMMARY_LENGTH}
        placeholder="One or two sentences shown under the title: what will readers get?"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.currentTarget.blur()
          }
        }}
        onBlur={save}
        className="field-sizing-content w-full resize-none rounded-field bg-canvas px-3 py-2 text-body font-normal text-ink-strong ring-1 ring-line ring-inset transition-shadow placeholder:text-ink-faint hover:ring-line-strong focus-visible:ring-2 focus-visible:ring-sky focus-visible:outline-none"
      />
    </label>
  )
}
