/**
 * The home page's Season 2 announcement: before and after the launch instant.
 * node:test, run with `npx tsx --test src/components/landing/AnnouncementsSection.test.ts` from packages/web.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { staticMarkup } from './staticMarkup'
import { AnnouncementView } from './AnnouncementView'
import { formatLaunchLocal, SEASON_2_LAUNCH } from '../../lib/season'

const DAY = 24 * 60 * 60 * 1000

function render(now: Date, zone = 'America/Chicago'): string {
  return staticMarkup(createElement(AnnouncementView, { now, localTime: formatLaunchLocal(SEASON_2_LAUNCH, zone, 'en-US') }))
}

test('before launch: coming, the viewer time in a <time> with the exact instant, a countdown, the Eastern time', () => {
  const html = render(new Date(SEASON_2_LAUNCH.getTime() - 18 * DAY))
  assert.match(html, /Season 2 is coming/)
  assert.match(html, /<time dateTime="2026-12-19T17:00:00Z">Saturday, December 19, 2026 at 11:00 AM CST<\/time>/)
  assert.match(html, /\(your time\)/)
  assert.match(html, /in 18 days/)
  assert.match(html, /12:00 PM Eastern \(EST\)/)
  assert.match(html, /See Season 1&#39;s records|See Season 1's records/)
  assert.ok(!html.includes('is live'))
})

test('from the launch instant: live, no countdown, a way to join', () => {
  const html = render(new Date(SEASON_2_LAUNCH.getTime()))
  assert.match(html, /Season 2 is live/)
  assert.match(html, /How to join/)
  assert.ok(!html.includes('is coming'))
  assert.ok(!html.includes('(your time)'))
})

test('the picture has a text alternative', () => {
  assert.match(render(new Date(0)), /<img [^>]*alt="Boone[^"]+"/)
})
