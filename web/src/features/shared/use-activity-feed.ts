import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useRepositories } from '@/composition/repositories'
import type { ActivityFilter } from '@/domain/models'
import { unwrap } from '@/domain/result'

/** The server sends at most this many activity lines at once. */
const MAX = 500

/**
 * An activity list, newest first, a page at a time: "Show more" asks the server for a longer list. The lines
 * already shown stay while the longer list loads.
 */
export function useActivityFeed(filter: Omit<ActivityFilter, 'limit'>, size = 20) {
  const { dashboard } = useRepositories()
  const [limit, setLimit] = useState(size)
  const q = useQuery({
    queryKey: ['activity', filter, limit],
    queryFn: async () => unwrap(await dashboard.activity({ ...filter, limit })),
    placeholderData: keepPreviousData,
  })
  const items = q.data ?? []
  return {
    items,
    loading: q.isPending,
    /** A full page came back, so there may be older lines. */
    more: items.length >= limit && limit < MAX,
    loadingMore: q.isFetching && q.isPlaceholderData,
    showMore: () => setLimit((n) => Math.min(MAX, n + size)),
  } as const
}
