import { useEffect, useState } from 'react'
import { SEASON_2_LAUNCH } from '../lib/season'

/** setTimeout's longest wait (about 24.8 days); a longer one fires at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/**
 * The current time, refreshed every `everyMs` (default 30 s) for countdowns, and also at
 * the exact `switchAt` instant (default Season 2's launch). Without that, sections that
 * change at the launch could flip up to `everyMs` late, and at different moments.
 */
export function useNow(everyMs = 30_000, switchAt: Date = SEASON_2_LAUNCH): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), everyMs)
    return () => window.clearInterval(id)
  }, [everyMs])
  useEffect(() => {
    const wait = switchAt.getTime() - Date.now()
    if (wait <= 0 || wait > MAX_TIMEOUT_MS) return
    const id = window.setTimeout(() => setNow(new Date()), wait + 50)
    return () => window.clearTimeout(id)
  }, [switchAt])
  return now
}
