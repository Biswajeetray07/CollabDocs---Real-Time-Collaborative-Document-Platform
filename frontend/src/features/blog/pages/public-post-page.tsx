import { lazy, Suspense } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { Logo } from '@/components/layout/logo'
import { QueryError } from '@/components/ui/query-error'
import { PageSpinner, Spinner } from '@/components/ui/spinner'
import { isApiError } from '@/lib/api/api-error'
import { useDocumentTitle } from '@/lib/document-title'
import { formatDate } from '@/lib/format'
import { blogApi } from '../api'
import { PostArticle } from '../components/post-article'
import { countStoredWords } from '../post-length'

/** The editor's read-only renderer is large: the title and summary show before it arrives. */
const StaticDocument = lazy(() => import('@/features/editor/components/static-document'))

/** /blog/:slug: a published post, for anyone, signed in or not. */
export default function PublicPostPage() {
  const slug = useParams().slug ?? ''
  // Not in ../hooks.ts: readers would download the app's live connection with it.
  const query = useQuery({
    queryKey: ['public-post', slug],
    queryFn: ({ signal }) => blogApi.getPublic(slug, signal),
  })
  // 400: an address no post could have. Checked first: a refetch may find it taken down.
  const notFound =
    query.isError && isApiError(query.error) && [400, 404].includes(query.error.status)
  const post = notFound ? undefined : query.data
  useDocumentTitle(notFound ? 'Post not found' : post?.title)

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-176 flex-col px-5 py-10 sm:py-16">
      <main className="flex-1">
        {post ? (
          <PostArticle
            title={post.title}
            summary={post.summary}
            tags={post.tags}
            author={post.author}
            words={countStoredWords(post.content)}
            date={formatDate(post.publishedAt)}
          >
            <Suspense fallback={<Spinner className="size-5" label="Loading the post" />}>
              {/* Keyed: it reads its content once, and an update brings a new one. */}
              <StaticDocument key={post.updatedAt} content={post.content} />
            </Suspense>
          </PostArticle>
        ) : notFound ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <h1 className="text-title">This post isn't here</h1>
            <p className="text-body text-ink-muted">
              The link may be wrong, or the post was taken down.
            </p>
          </div>
        ) : query.isError ? (
          <QueryError
            what="this post"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : (
          <PageSpinner label="Loading the post" />
        )}
      </main>
      <footer className="mt-16 flex items-center gap-2 border-t border-line-soft pt-6 text-small text-ink-faint">
        Written with
        <Link to="/" aria-label="CollabDocs home">
          <Logo />
        </Link>
      </footer>
    </div>
  )
}
