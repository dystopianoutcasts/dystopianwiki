/**
 * OutcastPays Installer download data. node:test, run with
 * `npx tsx --test src/data/outcastPays.test.ts` from packages/web.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  PAYS_BYTES,
  PAYS_DOWNLOAD_PATH,
  PAYS_FILE,
  PAYS_HASH_COMMAND,
  PAYS_SHA256,
  PAYS_VERSION,
  formatPaysMegabytes,
} from './outcastPays'

const publicDir = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'public')

test('the download is the versioned zip in the site downloads folder', () => {
  assert.equal(PAYS_FILE, `OutcastPaysInstaller-${PAYS_VERSION}.zip`)
  assert.equal(PAYS_DOWNLOAD_PATH, `/downloads/${PAYS_FILE}`)
  assert.ok(PAYS_HASH_COMMAND.includes(PAYS_FILE))
})

test('the zip in public/downloads matches the size and SHA-256 shown on the page', () => {
  const file = join(publicDir, 'downloads', PAYS_FILE)
  assert.equal(statSync(file).size, PAYS_BYTES)
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex').toUpperCase()
  assert.equal(hash, PAYS_SHA256)
})

test('sizes read as megabytes with one decimal', () => {
  assert.equal(formatPaysMegabytes(PAYS_BYTES), '2.3 MB')
})
