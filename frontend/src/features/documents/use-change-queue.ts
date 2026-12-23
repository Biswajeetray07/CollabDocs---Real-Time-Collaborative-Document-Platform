import { useQueryClient } from '@tanstack/react-query'

/**
 * What every change to a document's details (a blog post's tags, a paper's authors) shares: they
 * run one after another, and only the last one reloads the details, so an earlier answer never
 * hides a newer change. `key` is the query key of the details.
 */
export function useChangeQueue(key: readonly string[]) {
  const queryClient = useQueryClient()
  // A change still counts as running while its own callbacks run.
  const isLast = () => queryClient.isMutating({ mutationKey: key }) === 1

  return {
    isLast,
    options: {
      mutationKey: key,
      scope: { id: key.join('/') },
      onSettled: () => {
        if (isLast()) void queryClient.invalidateQueries({ queryKey: key })
      },
    },
  }
}
