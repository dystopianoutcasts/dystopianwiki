/**
 * The home page's achievements (migration 056): the counters ("today", "this season") and the
 * "Latest achievements" list.
 *
 * Both poll through react-query, which pauses a refetch interval while the tab is hidden
 * (refetchIntervalInBackground is off) and refetches when the tab is shown again: the list
 * every 15 seconds, the counters every minute. A failed refresh throws, so react-query keeps
 * the last good data and `failed` is true until the next success. A missing function (056 not
 * applied) is `unavailable`: no error, the section hides and the counters read "TBD".
 */
import { useQuery } from '@tanstack/react-query'
import { auroraClient, AURORA_SERVER_ID } from '../lib/aurora'
import {
  callAchievementCounts,
  callLatestAchievements,
  type AchievementCounts,
  type LatestAchievements,
} from '../lib/achievements'
import { viewerTimeZone } from '../lib/homeSummaryRpc'

export const LATEST_POLL_MS = 15_000
export const COUNTS_POLL_MS = 60_000

export function useAchievementCounts(): { counts: AchievementCounts | null } {
  const query = useQuery({
    queryKey: ['achievements', 'counts', AURORA_SERVER_ID],
    queryFn: async () => {
      if (!auroraClient) return { counts: null, unavailable: false }
      const client = auroraClient
      return callAchievementCounts((fn, args) => client.rpc(fn, args), AURORA_SERVER_ID, viewerTimeZone())
    },
    refetchInterval: COUNTS_POLL_MS,
    refetchOnWindowFocus: true,
  })
  return { counts: query.data?.counts ?? null }
}

export interface LatestState {
  latest: LatestAchievements | null
  loading: boolean
  /** The last refresh failed; `latest` still holds the last good list, when there is one. */
  failed: boolean
  /** The functions do not exist yet. */
  unavailable: boolean
}

export function useLatestAchievements(): LatestState {
  const query = useQuery({
    queryKey: ['achievements', 'latest', AURORA_SERVER_ID],
    queryFn: async () => {
      if (!auroraClient) return { latest: null, unavailable: true }
      const client = auroraClient
      return callLatestAchievements((fn, args) => client.rpc(fn, args), AURORA_SERVER_ID)
    },
    refetchInterval: LATEST_POLL_MS,
    refetchOnWindowFocus: true,
    // The list is only as fresh as its poll: never serve a cached list as current.
    staleTime: LATEST_POLL_MS / 2,
  })
  return {
    latest: query.data?.latest ?? null,
    loading: query.isPending,
    failed: query.isError,
    unavailable: query.data?.unavailable ?? false,
  }
}
