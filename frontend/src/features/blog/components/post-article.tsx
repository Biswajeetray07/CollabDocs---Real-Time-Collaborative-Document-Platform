import type { ReactNode } from 'react'
import { Avatar } from '@/components/ui/avatar'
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
  const byline = [author && `By ${author}`, date, words > 0 && readingTime(words)]
    .filter(Boolean)
    .join(', ')

  return (
    <article className="article-text flex flex-col gap-8">
      <header className="flex flex-col gap-4 border-b border-sky-line pb-6">
        <h1 className="text-display wrap-anywhere sm:text-hero">{title}</h1>
        {summary && (
          <p className="text-heading font-normal wrap-anywhere text-ink-muted">{summary}</p>
        )}
        {byline && (
          <p className="flex items-center gap-2.5 text-small text-ink-muted">
            {author && <Avatar id={author} name={author} size="sm" />}
            {byline}
          </p>
        )}
        {tags.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <li
                key={tag}
                className="inline-flex h-6 items-center rounded-full bg-canvas px-2.5 text-caption font-medium text-ink ring-1 ring-line ring-inset"
              >
                {tag}
              </li>
            ))}
          </ul>
        )}
      </header>
      {children}
    </article>
  )
}
