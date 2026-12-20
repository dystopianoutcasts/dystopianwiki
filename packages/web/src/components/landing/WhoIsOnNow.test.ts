/**
 * Tests for "Who is on now" (T62, T77): the chips show usernames only (owner decision
 * 2026-12-19; there is no name switch).
 *
 * WhoIsOnNow has no hooks, so it renders with ./staticMarkup; the chip handler is found in
 * the element tree and called, as a click would.
 * node:test, run with `npx tsx --test src/components/landing/WhoIsOnNow.test.ts` from packages/web.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { buildDots, buildOnlineList, type MapDot, type OnlinePlayer } from '../../lib/serverNowDots'
import { staticMarkup } from './staticMarkup'
import { WhoIsOnNow } from './WhoIsOnNow'

// Invented players. The list sorts by username: "anon" < "rax" < "skye".
function online(username: string, x: number, y: number): OnlinePlayer {
  const dot: MapDot = { id: username, username, x, y }
  return { id: username, username, dot, noDot: null }
}

const DOTS: OnlinePlayer[] = [online('rax', 1, 2), online('skye', 3, 4), online('anon', 5, 6)]

function element(players: OnlinePlayer[] = DOTS, onShow: (d: MapDot) => void = () => {}) {
  return createElement(WhoIsOnNow, { players, onShow, emptyText: 'Nobody is on right now.' })
}

/** Every listed entry in order, button or plain text, with its secondary text, tags stripped. */
function entries(html: string): string[] {
  return [...html.matchAll(/<li class="home-onnow__item">(.*?)<\/li>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''))
}

function chips(html: string): string[] {
  return [...html.matchAll(/<button [^>]*class="home-onnow__name"[^>]*>(.*?)<\/button>/g)].map((m) => m[1])
}

/** Expands function components and collects every plain element, like a DOM walk. */
function elements(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((n) => elements(n, out))
  else if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode }
    if (typeof node.type === 'function') elements((node.type as (p: unknown) => ReactNode)(node.props), out)
    else {
      out.push(node)
      elements(props.children, out)
    }
  }
  return out
}

test('chips show usernames, sorted alphabetically', () => {
  const html = staticMarkup(element())
  assert.deepEqual(chips(html), ['anon', 'rax', 'skye'])
  assert.match(html, /aria-label="Show rax on the map"/)
})

test('there is no name switch: no radio pair, no legend', () => {
  const html = staticMarkup(element())
  assert.doesNotMatch(html, /type="radio"|home-namemode|Survivor name/)
  assert.match(html, /<div class="home-onnow__head"><h3 class="home-onnow__title">Who is on now \(3\)<\/h3><\/div>/)
})

test('nobody online: the empty text shows and no chip is drawn', () => {
  const html = staticMarkup(element([]))
  assert.match(html, /Nobody is on right now\./)
  assert.deepEqual(chips(html), [])
})

test('ServerNow labels the map dots by username and feeds the list every online player', () => {
  const src = readFileSync(new URL('./ServerNow.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /NameMode|nameMode|shownName/)
  assert.match(src, /truncateName\(dot\.username\)/)
  // T77: the list is fed every online player, the map markers only the dots.
  assert.match(src, /const \{ dots, online \} = useServerNow\(\)/)
  assert.match(src, /players=\{online\}/)
  assert.match(src, /\{dots\.map\(\(dot\) =>/)
})

// T77: the list is every online player, so its count agrees with the counter and the
// map's "Online now". Invented players, built through the same functions the hook uses.
// The server rows carry display_name; it must never reach the list. Built outside the
// call so the extra column passes the type check, as it does at runtime.
const ROWS = [
  { username: 'birch', display_name: 'Ada Birch', online: true, is_dead: false },
  { username: 'cole', display_name: 'Ben Cole', online: true, is_dead: true },
  { username: 'dunn', display_name: null, online: true, is_dead: false },
  { username: 'east', display_name: 'Cy East', online: false, is_dead: false },
]
const POSITIONS = [
  { username: 'birch', x: 10, y: 20 },
  { username: 'cole', x: 11, y: 21 },
  { username: 'east', x: 12, y: 22 },
]

function fromRows(onShow: (d: MapDot) => void = () => {}) {
  return element(buildOnlineList(ROWS, buildDots(ROWS, POSITIONS)), onShow)
}

test('a dead online player and one without a position are listed as plain text with the reason; an offline one is not', () => {
  const html = staticMarkup(fromRows())
  assert.deepEqual(entries(html), ['birch', 'cole (between characters)', 'dunn (no map position)'])
  assert.deepEqual(chips(html), ['birch'])
  assert.equal((html.match(/<button /g) ?? []).length, 1)
  assert.doesNotMatch(html, /east/)
})

test('the display_name on the server rows is ignored everywhere in the list', () => {
  const html = staticMarkup(fromRows())
  for (const survivor of ['Ada Birch', 'Ben Cole', 'Cy East']) assert.ok(!html.includes(survivor), survivor)
})

test('the heading counts every listed player, with or without a dot', () => {
  assert.match(staticMarkup(fromRows()), /<h3 class="home-onnow__title">Who is on now \(3\)<\/h3>/)
  assert.match(staticMarkup(element([])), /<h3 class="home-onnow__title">Who is on now \(0\)<\/h3>/)
})

test('only a player with a dot gets a button, and it shows that dot', () => {
  const shown: MapDot[] = []
  const buttons = elements(fromRows((d) => shown.push(d))).filter((e) => e.type === 'button')
  assert.equal(buttons.length, 1)
  ;(buttons[0].props as { onClick: () => void }).onClick()
  assert.deepEqual(
    shown.map((d) => [d.username, d.x, d.y]),
    [['birch', 10, 20]],
  )
})
