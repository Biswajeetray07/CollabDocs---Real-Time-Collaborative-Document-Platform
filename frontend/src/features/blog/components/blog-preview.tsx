import { useState } from 'react'
import type { Editor } from '@tiptap/react'
import StaticDocument from '@/features/editor/components/static-document'
import type { BlogDetails } from '../types'
import { PostArticle } from './post-article'

interface BlogPreviewProps {
  editor: Editor
  name: string
  /** Missing while they load. */
  details: BlogDetails | undefined
  words: number
}

/** The post as a reader would see it, with the text as it was when the preview opened. */
export function BlogPreview({ editor, name, details, words }: BlogPreviewProps) {
  const [content] = useState(() => editor.getJSON())

  return (
    <div className="border-t border-line-soft pt-6 sm:px-6">
      <PostArticle
        title={name}
        summary={details?.summary ?? ''}
        tags={details?.tags ?? []}
        author={details?.author ?? null}
        words={words}
      >
        {words > 0 ? (
          <StaticDocument content={content} />
        ) : (
          <p className="text-body text-ink-faint">Nothing written yet.</p>
        )}
      </PostArticle>
    </div>
  )
}
