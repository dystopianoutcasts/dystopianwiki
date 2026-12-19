/**
 * "Visited every town" (migration 055): a list, not an award. EveryTownList has no hooks, so
 * it renders with ./staticMarkup.
 * node:test, run with `npx tsx --test src/components/landing/EveryTown.test.ts` from packages/web.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { EVERY_TOWN_EMPTY, EVERY_TOWN_SHOWN, EVERY_TOWN_TITLE, SEASON_TOWNS, everyTownLead, parseSeasonRecords } from '../../lib/seasonRecords'
import { EveryTownList } from './EveryTown'
import { staticMarkup } from './staticMarkup'

const render = (data: Parameters<typeof EveryTownList>[0]['data']) =>
  staticMarkup(createElement(EveryTownList, { data, titleId: 't1' }))

test('no data, or no finisher: the title, the one-sentence rule and a plain "no one yet" line', () => {
  for (const data of [null, parseSeasonRecords({ every_town: { towns: SEASON_TOWNS.length, finishers: [] } })?.everyTown ?? null]) {
    const html = render(data)
    assert.ok(html.includes(EVERY_TOWN_TITLE))
    assert.ok(html.includes(EVERY_TOWN_EMPTY))
    assert.ok(!html.includes('<ul'), 'no empty list element')
    assert.ok(html.includes('every-town__lead'))
  }
  assert.equal(EVERY_TOWN_EMPTY, 'No one has finished yet.')
})

test('the lead says what the list is and how to join, and names every town', () => {
  const lead = everyTownLead(SEASON_TOWNS.length)
  assert.equal(lead.split('. ').length, 1, 'one sentence')
  assert.ok(lead.includes(`all ${SEASON_TOWNS.length} towns`) && lead.includes('earliest finisher first'))
  for (const town of SEASON_TOWNS) assert.ok(lead.includes(town), town)
})

test('finishers show in the order given with the day they finished, as readable text', () => {
  const r = parseSeasonRecords({
    every_town: {
      towns: SEASON_TOWNS.length,
      finishers: [
        { name: 'Roadie', t: new Date(2026, 11, 21, 18, 30).toISOString() },
        { name: 'Lifer', t: new Date(2026, 11, 23, 9, 5).toISOString() },
        { name: 'NoDate', t: null },
      ],
    },
  })
  const html = render(r?.everyTown ?? null)
  assert.ok(html.indexOf('Roadie') < html.indexOf('Lifer'))
  assert.ok(html.includes('finished <time dateTime="'))
  assert.ok(html.includes('>Dec 21<') && html.includes('>Dec 23<'))
  assert.ok(html.includes('NoDate'))
  assert.ok(html.includes('<ul class="every-town__list" aria-labelledby="t1">'))
  assert.ok(!html.includes('No one has finished yet.'))
  // Nothing needs a hover or a key: no handlers, no tabindex, no title attribute.
  assert.ok(!/tabindex|title=|onclick/i.test(html))
})

test('the list shows on the home section and the records page, and the saved season 1 page gates it', () => {
  const home = readFileSync(new URL('./SeasonRecords.tsx', import.meta.url), 'utf8')
  assert.equal((home.match(/<EveryTownBlock/g) ?? []).length, 2, 'teaser and live section')
  const page = readFileSync(new URL('../../pages/RecordsPage.tsx', import.meta.url), 'utf8')
  assert.ok(/hasLedger === true && <EveryTownBlock/.test(page), 'archive shows it only with Ledger data')
  assert.ok(/awardCards\(archive\.records, \{ archive: true \}\)/.test(page), 'archive cards')
})

const many = (n: number) =>
  parseSeasonRecords({
    every_town: { towns: SEASON_TOWNS.length, finishers: Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, t: new Date(2026, 11, 21, 12, i).toISOString() })) },
  })?.everyTown ?? null
const renderMany = (n: number, expanded: boolean) =>
  staticMarkup(createElement(EveryTownList, { data: many(n), titleId: 't1', expanded, onToggle: () => undefined }))
const items = (html: string) => (html.match(/<li /g) ?? []).length

test('over 50 finishers: the first 50 show with a real "Show all N" button, and all show once expanded', () => {
  const collapsed = renderMany(60, false)
  assert.equal(items(collapsed), EVERY_TOWN_SHOWN)
  assert.ok(collapsed.includes('P50<') && !collapsed.includes('P51<'))
  assert.ok(collapsed.includes('<button type="button" class="every-town__button" aria-expanded="false">Show all 60</button>'))
  const open = renderMany(60, true)
  assert.equal(items(open), 60)
  assert.ok(open.includes('aria-expanded="true">Show first 50</button>'))
})

test('50 or fewer finishers: all show and there is no button', () => {
  for (const n of [1, 50]) {
    const html = renderMany(n, false)
    assert.equal(items(html), n)
    assert.ok(!html.includes('<button'))
  }
  assert.equal(items(renderMany(51, false)), 50)
})

test('the block owns the open/closed state, wired to the list and the button', () => {
  const src = readFileSync(new URL('./EveryTown.tsx', import.meta.url), 'utf8')
  assert.ok(/useState\(false\)/.test(src) && /onToggle=\{\(\) => setExpanded/.test(src))
})
