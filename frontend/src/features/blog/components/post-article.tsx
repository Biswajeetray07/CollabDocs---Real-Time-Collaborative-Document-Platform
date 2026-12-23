import type { ReactNode } from 'react'
import { Tag } from '@/components/ui/tag'
import { readingTime } from '../post-length'

interface PostArticleProps {
  title: string
  summary: string
  tags: string[]
  author: string | null
  words: number
  /** When it was published, ready to show; not known in a preview. */
  date?: string
  /** The text. */
  children: ReactNode
}

/** A post as readers see it: the public page and the preview both draw it with this. */
export function PostArticle({
  title,
  summary,
  tags,
  author,
  words,
  date,
  children,
}: PostArticleProps) {
  const byline = [author, date, words > 0 && readingTime(words)].filter(Boolean).join(' · ')

  return (
    <article className="article-text flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-display wrap-anywhere">{title}</h1>
        {summary && <p className="text-heading wrap-anywhere text-ink-muted">{summary}</p>}
        {byline && <p className="text-small text-ink-faint">{byline}</p>}
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
          </div>
        )}
      </header>
      {children}
    </article>
  )
}
