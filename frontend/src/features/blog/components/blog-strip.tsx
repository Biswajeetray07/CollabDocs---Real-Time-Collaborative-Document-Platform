import { useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { EyeIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { QueryError } from '@/components/ui/query-error'
import { TagsField } from '@/components/ui/tags-field'
import { cn } from '@/lib/cn'
import { useBlogDetails, useUpdateBlog } from '../hooks'
import { countWords, readingTime } from '../post-length'
import { MAX_SUMMARY_LENGTH, MAX_TAG_LENGTH, MAX_TAGS } from '../types'
import { BlogPreview } from './blog-preview'
import { PublishBar } from './publish-bar'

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
 * Above a blog post's text: whether it is public, its summary and tags, how long it is, and how
 * readers see it.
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
    <section
      aria-label="Blog post details"
      className="flex flex-col gap-3 rounded-card border border-line-soft bg-canvas px-4 py-3"
    >
      {details ? (
        <>
          <PublishBar
            workspaceId={workspaceId}
            documentId={documentId}
            details={details}
            empty={words === 0}
            canEdit={canEdit}
            canPublish={canPublish}
          />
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
        <div aria-hidden="true" className="h-40" />
      )}

      <div className="flex items-center justify-between gap-3 border-t border-line-soft pt-3">
        <p className="text-small text-ink-muted">
          {words === 1 ? '1 word' : `${words.toLocaleString()} words`}
          {words > 0 && ` · ${readingTime(words)}`}
        </p>
        <Button
          variant="secondary"
          size="sm"
          icon={<EyeIcon className="size-4" />}
          onClick={() => setPreviewing(true)}
        >
          Preview
        </Button>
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
      <p className={cn('text-body', summary ? 'text-ink' : 'text-ink-faint')}>
        {summary || 'No summary yet'}
      </p>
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
    <label className="flex flex-col gap-1">
      <span className="flex justify-between text-small text-ink-muted">
        Summary
        {draft !== null && (
          <span className="font-mono text-caption text-ink-faint">
            {draft.length}/{MAX_SUMMARY_LENGTH}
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
        className="field-sizing-content w-full resize-none rounded-chip bg-transparent text-body text-ink-strong placeholder:text-ink-faint focus-visible:outline-none"
      />
    </label>
  )
}

