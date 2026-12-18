/**
 * Tests for "Join in four steps": step 1 (T61), the Workshop collection links, and step 2, Outcast
 * Overclock (owner, 2026-12-18: highly recommended, not required to join).
 *
 * Renders GetTheModsStep (the step JoinSteps uses) to markup with ./staticMarkup; JoinSteps itself
 * needs the Supabase client, so the test also checks by source that it renders this step.
 * node:test, run with `npx tsx --test src/components/landing/JoinSteps.test.ts` from packages/web.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { staticMarkup } from './staticMarkup'
import { GetTheModsStep } from './GetTheModsStep'
import { GetOverclockStep, type StepLinkProps } from './GetOverclockStep'

const WEB = 'https://steamcommunity.com/sharedfiles/filedetails/?id=3812193886'
const APP = 'steam://url/CommunityFilePage/3812193886'

/** With a collection given by the caller. */
function render(workshop: number | null): string {
  return staticMarkup(createElement(GetTheModsStep, { workshop, collectionId: '3812193886' }))
}

/** With no collection (id null): the "Coming soon" form. */
function renderNoCollection(workshop: number | null): string {
  return staticMarkup(createElement(GetTheModsStep, { workshop, collectionId: null }))
}

/** Every <a ...>text</a> in the markup, in order, as { attrs, text }. */
function links(html: string): { attrs: string; text: string }[] {
  return [...html.matchAll(/<a ([^>]*)>(.*?)<\/a>/g)].map((m) => ({ attrs: m[1], text: m[2] }))
}

test('step 1: the web link is first, opens the https collection page in a new tab', () => {
  const [web] = links(render(null))
  assert.match(web.text, /^Open the collection on Steam$/)
  assert.ok(web.attrs.includes(`href="${WEB.replace(/&/g, '&amp;')}"`), web.attrs)
  assert.ok(web.attrs.includes('target="_blank"'))
  assert.ok(web.attrs.includes('rel="noopener noreferrer"'))
})

test('step 1: the app link opens the steam:// page, no new tab, says it needs Steam on this PC', () => {
  const [, app] = links(render(null))
  assert.match(app.text, /^Open in the Steam app/)
  assert.match(app.text, /needs Steam on this PC/)
  assert.ok(app.attrs.includes(`href="${APP}"`), app.attrs)
  assert.ok(!app.attrs.includes('target='))
})

test('step 1: two links with distinct names', () => {
  const all = links(render(null))
  assert.equal(all.length, 2)
  assert.notEqual(all[0].text, all[1].text)
})

test('step 1: TBD is gone, Subscribe to all is said, the item count shows when known', () => {
  const html = render(171)
  assert.ok(!html.includes('TBD'))
  assert.match(html, /Subscribe to all/)
  assert.match(html, /\(171 Workshop items\)/)
  assert.ok(!render(null).includes('Workshop items)'))
})

test('step 1: as shipped, it links the Season 2 collection (3856796535) on the web and in the Steam app', () => {
  const html = staticMarkup(createElement(GetTheModsStep, { workshop: 96 }))
  const [web, app] = links(html)
  assert.ok(web.attrs.includes('href="https://steamcommunity.com/sharedfiles/filedetails/?id=3856796535"'), web.attrs)
  assert.ok(app.attrs.includes('href="steam://url/CommunityFilePage/3856796535"'), app.attrs)
  assert.ok(!html.includes('Coming soon'), html)
  assert.match(html, /Subscribe to all/)
  assert.match(html, /\(96 Workshop items\)/)
})

test('step 1: with no collection it says Coming soon, links no collection, hides the count', () => {
  const html = renderNoCollection(92)
  assert.match(html, /Coming soon/)
  assert.ok(!html.includes('steamcommunity.com'), html)
  assert.ok(!html.includes('steam://'), html)
  assert.ok(!html.includes('Workshop items)'), html)
  assert.ok(!html.includes('Subscribe to all'), html)
  // The one link left is the Discord one, and it says what it is for.
  const all = links(html)
  assert.equal(all.length, 1)
  assert.match(all[0].text, /Discord/)
})

test('step 1: past the launch with still no collection, it no longer promises "before Season 2 opens"', () => {
  const before = staticMarkup(createElement(GetTheModsStep, { workshop: null, collectionId: null, launched: false }))
  const after = staticMarkup(createElement(GetTheModsStep, { workshop: null, collectionId: null, launched: true }))
  assert.match(before, /before\s+Season 2 opens/)
  assert.ok(!/before\s+Season 2 opens/.test(after), after)
  assert.match(after, /Our Discord has the link/)
})

test('JoinSteps renders GetTheModsStep as step 1 and no longer reads TBD', () => {
  const src = readFileSync(new URL('./JoinSteps.tsx', import.meta.url), 'utf8')
  assert.match(src, /<GetTheModsStep workshop=\{workshop\} \/>/)
  assert.ok(!/\bTBD\b/.test(src.replace(/^\/\/.*$/gm, '')))
})

/** Stands in for react-router's Link: an <a> to the same path. */
function TestLink({ to, children }: StepLinkProps) {
  return createElement('a', { href: to }, children)
}

test('step 2: Outcast Overclock, marked highly recommended (not required), links the /buddy page by name', () => {
  const html = staticMarkup(createElement(GetOverclockStep, { LinkComponent: TestLink }))
  assert.match(html, /<span class="home-step__number" aria-hidden="true">2<\/span>/)
  assert.match(html, /Get Outcast Overclock<\/h3>/)
  assert.match(html, /Highly recommended/)
  assert.match(html, /You can join without it/)
  assert.doesNotMatch(html, /[Rr]equired/)
  const all = links(html)
  assert.equal(all.length, 1)
  assert.equal(all[0].attrs, 'href="/buddy"')
  assert.equal(all[0].text, 'Get Outcast Overclock')
})

test('step 2: says what it does in one short paragraph: Java, a faster start, game memory (RAM)', () => {
  const html = staticMarkup(createElement(GetOverclockStep, { LinkComponent: TestLink }))
  assert.match(html, /Java side of our mods/)
  assert.match(html, /faster start/)
  assert.match(html, /game\s+memory \(RAM\)/)
  // Short like the other steps (owner, 2026-12-18): no bullet list, the longer answers are on /buddy.
  assert.ok(!html.includes('<ul'), html)
  assert.equal(html.match(/<p>/g)?.length, 2, html)
})

test('every step ends in a button-styled main action', () => {
  const mods = staticMarkup(createElement(GetTheModsStep, { workshop: 96, collectionId: '3812193886' }))
  const soon = renderNoCollection(null)
  const overclock = staticMarkup(createElement(GetOverclockStep, { LinkComponent: TestLink }))
  for (const html of [mods, soon]) {
    assert.match(html, /<div class="home-step__actions"><a class="home-step__button"/, html)
  }
  // TestLink drops className, so step 2 is checked by source as well as by markup.
  assert.match(overclock, /<div class="home-step__actions">/)
  const src = readFileSync(new URL('./GetOverclockStep.tsx', import.meta.url), 'utf8')
  assert.match(src, /to=\{OVERCLOCK_PATH\} className="home-step__button"/)
  const join = readFileSync(new URL('./JoinSteps.tsx', import.meta.url), 'utf8')
  assert.match(join, /className="home-step__button" href=\{DISCORD_URL\}/)
})

test('step 3: IP and port as a labeled list, no stray comma after the Copy button', () => {
  const src = readFileSync(new URL('./JoinSteps.tsx', import.meta.url), 'utf8')
  assert.match(src, /<dt>IP<\/dt>\s*<dd><CopyField value=\{SERVER_IP\} what="IP" \/><\/dd>/)
  assert.match(src, /<dt>Port<\/dt>\s*<dd><CopyField value=\{String\(SERVER_PORT\)\} what="port" \/><\/dd>/)
  assert.ok(!/<CopyField[^>]*\/>,/.test(src), 'a comma after a CopyField wraps onto its own line')
})

test('JoinSteps: four steps, in order: mods, Overclock, Connect, Discord', () => {
  const src = readFileSync(new URL('./JoinSteps.tsx', import.meta.url), 'utf8')
  assert.match(src, /Join in four steps/)
  assert.ok(!/Join in three steps/.test(src))
  const order = ['<GetTheModsStep', '<GetOverclockStep LinkComponent={StepLink} />', '>Connect<', '>Say hi on Discord<'].map(
    (m) => src.indexOf(m),
  )
  assert.ok(order.every((i) => i >= 0), String(order))
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  assert.match(src, /aria-hidden="true">3<\/span>\s*<h3 className="home-step__title">Connect/)
  assert.match(src, /aria-hidden="true">4<\/span>\s*<h3 className="home-step__title">Say hi on Discord/)
})
