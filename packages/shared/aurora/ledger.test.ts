// Run with: deno test packages/shared/aurora/ledger.test.ts
// The OutcastLedger reader and its tail step (season records, migration 055).
import { buildLedgerRows, LEDGER_CAPS, LEDGER_TOWNS, parseLedgerLine, readLedgerChunk, SEASON_2_LAUNCH_MS } from './ledger.ts';
import { emptyLedgerTotals, ledgerCatchUp, openLedger } from './ledger-tail.ts';
import type { Row } from './ingest-core.ts';
import type { TailConfig, TailDb, TailSession } from './tail.ts';

function assertEquals<T>(actual: T, expected: T, msg = ''): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} expected ${e} got ${a}`);
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const enc = new TextEncoder();
const AFTER = SEASON_2_LAUNCH_MS + 60_000;
const BEFORE = SEASON_2_LAUNCH_MS - 60_000;

/** A sum line as the game writes it: PZ's own bracket groups, the marker, the JSON and PZ's period. */
function sumLine(fields: Record<string, unknown>): string {
  return `[19-12-26 12:05:00.000] [ 12:05:00] M1 ${JSON.stringify({ k: 'sum', t: AFTER, u: 'alice', why: 'timer', win: 300, ...fields })}.\n`;
}

// ---------------------------------------------------------------------------
// The line reader
// ---------------------------------------------------------------------------

Deno.test('a sum line keeps the six counters and the named towns, nothing else', () => {
  const line = sumLine({
    drv: { m: 1234 },
    world: { fish: 2, hunt: 1, forage: 5, trash: 9 },
    heal: { 'scratch:Hand_L': 2, 'fracture:Foot_R': 1 },
    tw: { Muldraugh: 3, 'The wilds': 2, 'Echo Creek': 1, Rosewood: 0 },
    twin: { Louisville: 1 },
    dmg: { FALLDOWN: { n: 1, s: 12.3 } },
    kw: { 'Base.Axe': 2 },
    sess: 99999,
    x: 10500,
    y: 10250,
  });
  const r = parseLedgerLine(line.trimEnd(), SEASON_2_LAUNCH_MS);
  assert('sum' in r, 'kept');
  if ('sum' in r) {
    assertEquals(r.sum, {
      username: 'alice',
      t: AFTER,
      driveM: 1234,
      fish: 2,
      hunted: 1,
      forage: 5,
      activeS: 300,
      healed: 3,
      towns: ['Muldraugh', 'Echo Creek'],
      clamped: [],
    });
    // No position, weapon, damage or session field is carried.
    assertEquals(Object.keys(r.sum).sort(), ['activeS', 'clamped', 'driveM', 'fish', 'forage', 'healed', 'hunted', 't', 'towns', 'username']);
  }
});

Deno.test('active seconds are the window minus the frozen gap, never the visit total (sess)', () => {
  const r = parseLedgerLine(sumLine({ win: 300, gap: 120, sess: 40000, drv: { m: 1 } }).trimEnd(), SEASON_2_LAUNCH_MS);
  assert('sum' in r && r.sum.activeS === 180, `active ${JSON.stringify(r)}`);
});

Deno.test('a line before the launch instant is ignored, one exactly at it counts', () => {
  const early = parseLedgerLine(sumLine({ t: BEFORE, drv: { m: 500 } }).trimEnd(), SEASON_2_LAUNCH_MS);
  assertEquals(early, { skip: 'before-floor' });
  const edge = parseLedgerLine(sumLine({ t: SEASON_2_LAUNCH_MS, drv: { m: 500 } }).trimEnd(), SEASON_2_LAUNCH_MS);
  assert('sum' in edge, 'at the instant counts');
});

Deno.test('other kinds, other markers, bad JSON and unnamed players are never read', () => {
  const none = [
    `[x] M1 {"k":"pos","t":${AFTER},"u":"alice","x":1,"y":2,"note":"sum"}.`,
    `[x] A1 {"k":"sum","t":${AFTER},"u":"alice","drv":{"m":9}}.`,
    `[x] M1 {"k":"sum","t":${AFTER},"u":"alice","drv":{"m":9`,
    `[x] M1 {"k":"sum","t":${AFTER},"u":"","drv":{"m":9}}.`,
    `[x] M1 {"k":"sum","t":"soon","u":"alice","drv":{"m":9}}.`,
    `[x] M1 {"k":"sum","t":${AFTER},"u":"alice"}.`,
    'plain text mentioning "sum"',
  ];
  for (const l of none) assert(!('sum' in parseLedgerLine(l, SEASON_2_LAUNCH_MS)), `read: ${l}`);
});

Deno.test('hostile counters are zero: negative, huge, text, NaN-ish', () => {
  const r = parseLedgerLine(
    sumLine({ drv: { m: -5 }, world: { fish: 'many', hunt: 1e12, forage: 2.9 }, heal: { a: -1, b: 'x', c: 2 } }).trimEnd(),
    SEASON_2_LAUNCH_MS,
  );
  assert('sum' in r, 'kept');
  if ('sum' in r) assertEquals([r.sum.driveM, r.sum.fish, r.sum.hunted, r.sum.forage, r.sum.healed], [0, 0, 0, 2, 2]);
});

Deno.test('the town list is the 23 named Season 2 towns, not the wilds or the region', () => {
  assertEquals(LEDGER_TOWNS.length, 23);
  assert(!LEDGER_TOWNS.includes('The wilds'), 'wilds');
  assert(!LEDGER_TOWNS.includes('south of Echo Creek'), 'region');
});

Deno.test('a chunk reads only complete lines and stops its count at the last newline', () => {
  const a = sumLine({ drv: { m: 10 } });
  const b = sumLine({ drv: { m: 20 }, u: 'bob' });
  const half = b.slice(0, 40);
  const bytes = enc.encode(a + half);
  const r = readLedgerChunk(bytes, 1000, SEASON_2_LAUNCH_MS);
  assertEquals(r.consumed, enc.encode(a).length);
  assertEquals(r.lines.map((l) => [l.username, l.driveM, l.offset]), [['alice', 10, 1000]]);
});

Deno.test('a multi-byte name is kept whole', () => {
  const r = readLedgerChunk(enc.encode(sumLine({ u: 'Zoë日本', drv: { m: 3 } })), 0, SEASON_2_LAUNCH_MS);
  assertEquals(r.lines[0].username, 'Zoë日本');
});

// ---------------------------------------------------------------------------
// The real wrapping, and the plausibility caps
// ---------------------------------------------------------------------------

Deno.test('a sum line in the real file wrapping is read: one timestamp group, M1, JSON, a trailing period', () => {
  // The boot line below is copied from Main's Ledger log (2026-12-15); the sum line is written the same way.
  const boot = '[15-12-26 20:01:38.578] M1 {"k":"boot","src":"server","t":1797364893525,"v":"0.3.7"}.';
  assert(!('sum' in parseLedgerLine(boot, 0)), 'a boot line is not a sum');
  const sum = `[15-12-26 20:06:38.600] M1 {"k":"sum","t":${AFTER},"u":"alice","why":"timer","win":300,"drv":{"m":42},"src":"server"}.`;
  const r = parseLedgerLine(sum, SEASON_2_LAUNCH_MS);
  assert('sum' in r && r.sum.driveM === 42 && r.sum.username === 'alice' && r.sum.activeS === 300, `real wrapping ${JSON.stringify(r)}`);
  // And through the chunk reader with CRLF line ends.
  const chunk = readLedgerChunk(enc.encode(boot + '\r\n' + sum + '\r\n'), 0, SEASON_2_LAUNCH_MS);
  assertEquals(chunk.lines.map((l) => l.driveM), [42]);
});

Deno.test('caps: one bad line cannot become the record; each counter is clamped and the line noted', () => {
  assertEquals(LEDGER_CAPS, { activeS: 600, driveM: 30_000, fish: 100, hunted: 100, forage: 300, healed: 100 });
  const bad = sumLine({ win: 3600, drv: { m: 9_000_000 }, world: { fish: 5000, hunt: 101, forage: 301 }, heal: { 'scratch:Hand_L': 60, 'burn:Hand_R': 60 } });
  const r = readLedgerChunk(enc.encode(bad), 0, SEASON_2_LAUNCH_MS);
  const l = r.lines[0];
  assertEquals([l.activeS, l.driveM, l.fish, l.hunted, l.forage, l.healed], [600, 30_000, 100, 100, 300, 100]);
  assertEquals(l.clamped.sort(), ['activeS', 'driveM', 'fish', 'forage', 'healed', 'hunted']);
  assertEquals(r.stats.clamped, 1);
  // A normal line, and one exactly at the caps, is not touched.
  const ok = readLedgerChunk(enc.encode(sumLine({ win: 600, drv: { m: 30_000 }, world: { fish: 100 } })), 0, SEASON_2_LAUNCH_MS);
  assertEquals([ok.lines[0].activeS, ok.lines[0].driveM, ok.lines[0].fish, ok.stats.clamped], [600, 30_000, 100, 0]);
});

// ---------------------------------------------------------------------------
// The tail step: cursor, restarts, catch-up, idempotent rows
// ---------------------------------------------------------------------------

const FILE = '2026-12-19_17-00_OutcastLedger.txt';
const CFG: TailConfig = { serverId: 'outcasts-main', logDir: 'Logs', maxReadBytes: 262_144, batchRows: 500 };

class FakeFile {
  bytes = new Uint8Array(0);
  append(s: string): void {
    const add = enc.encode(s);
    const next = new Uint8Array(this.bytes.length + add.length);
    next.set(this.bytes, 0);
    next.set(add, this.bytes.length);
    this.bytes = next;
  }
}

/** A log directory of Ledger files (and one Aurora file that must be ignored). */
class FakeDir {
  files = new Map<string, FakeFile>();
  file(name: string): FakeFile {
    let f = this.files.get(name);
    if (!f) this.files.set(name, (f = new FakeFile()));
    return f;
  }
  session(): TailSession & { reads: number } {
    const dir = this;
    const s = {
      reads: 0,
      list: () => Promise.resolve([{ name: 'x_Aurora.txt', isDir: false }, ...[...dir.files.keys()].map((name) => ({ name, isDir: false }))]),
      stat: (path: string) => Promise.resolve({ size: dir.files.get(path.split('/').pop()!)!.bytes.length }),
      readRange: (path: string, offset: number, length: number) => {
        s.reads++;
        return Promise.resolve(dir.files.get(path.split('/').pop()!)!.bytes.slice(offset, offset + length));
      },
    };
    return s;
  }
}

/** A database with the 055 objects: ledger_apply keeps the first row for a key, like the real function. */
function fakeDb(opts: { missing?: boolean } = {}): TailDb & { sums: Map<string, Row>; cursor: Row | null; sent: number; total: number } {
  const missingErr = () => new Error('rpc: 404 {"code":"PGRST202","message":"Could not find the function"}');
  const db = {
    sums: new Map<string, Row>(),
    cursor: null as Row | null,
    sent: 0,
    /** The sum of drive_m over NEW rows: what the totals table would hold. */
    total: 0,
    select: <T>() => {
      if (opts.missing) return Promise.reject(new Error('select: 404 {"code":"PGRST205","message":"Could not find the table"}'));
      return Promise.resolve((db.cursor ? [db.cursor] : []) as T[]);
    },
    upsert: (table: string, rows: Row[]) => {
      if (opts.missing) return Promise.reject(missingErr());
      if (table !== 'ledger_cursor') throw new Error(`unexpected table ${table}`);
      db.cursor = rows[0];
      return Promise.resolve();
    },
    rpc: (fn: string, args: Row) => {
      if (opts.missing) return Promise.reject(missingErr());
      if (fn !== 'ledger_apply') throw new Error(`unexpected rpc ${fn}`);
      let fresh = 0;
      for (const r of args.p_rows as Row[]) {
        db.sent++;
        const key = `${args.p_server}|${r.file_name}|${r.line_offset}`;
        if (db.sums.has(key)) continue;
        db.sums.set(key, r);
        db.total += r.drive_m as number;
        fresh++;
      }
      return Promise.resolve({ new: fresh, counted: fresh });
    },
    patch: () => Promise.resolve(),
    delete: () => Promise.resolve(),
  };
  return db;
}

async function runOnce(dir: FakeDir, db: TailDb, cfg: TailConfig = CFG) {
  const session = dir.session();
  const state = await openLedger(session, db, cfg);
  const totals = emptyLedgerTotals();
  await ledgerCatchUp(session, db, cfg, state, totals, { budgetMs: 10_000 });
  return { state, totals, session };
}

Deno.test('a rerun counts nothing twice: the cursor moves, and a lost cursor still adds nothing', async () => {
  const dir = new FakeDir();
  const file = dir.file(FILE);
  file.append(sumLine({ drv: { m: 100 } }) + sumLine({ drv: { m: 50 }, u: 'bob' }));
  const db = fakeDb();

  await runOnce(dir, db);
  assertEquals([db.sums.size, db.total], [2, 150]);

  // Run 2: a new run loads the cursor from the database and reads nothing.
  const sentBefore = db.sent;
  const r2 = await runOnce(dir, db);
  assertEquals([db.sums.size, db.total, db.sent, r2.totals.stats.kept], [2, 150, sentBefore, 0]);

  // The file grows by one line and a half; only the whole line is counted, once, even on the same state.
  const next = sumLine({ drv: { m: 7 } });
  file.append(next + next.slice(0, 30));
  const session = dir.session();
  const state = await openLedger(session, db, CFG);
  const t = emptyLedgerTotals();
  await ledgerCatchUp(session, db, CFG, state, t, { budgetMs: 10_000 });
  assertEquals([db.sums.size, db.total], [3, 157]);
  const sentAfterGrowth = db.sent;
  await ledgerCatchUp(session, db, CFG, state, t, { budgetMs: 10_000 });
  assertEquals([db.sums.size, db.total, db.sent], [3, 157, sentAfterGrowth]);

  // The cursor is lost (a failed write, a restored backup): the bytes are read again, the keys refuse them.
  db.cursor = null;
  const sentBeforeLost = db.sent;
  await runOnce(dir, db);
  assert(db.sent > sentBeforeLost, 'the lines were sent again');
  assertEquals([db.sums.size, db.total], [3, 157]);
});

Deno.test('a server restart: the old file is drained to its end first (the leave sums), then the new file is read from zero', async () => {
  const dir = new FakeDir();
  const oldName = '2026-12-19_17-00_OutcastLedger.txt';
  const newName = '2026-12-19_20-00_OutcastLedger.txt';
  const old = dir.file(oldName);
  old.append(sumLine({ drv: { m: 100 } }));
  const db = fakeDb();
  await runOnce(dir, db);
  assertEquals(db.total, 100);

  // Between two runs the server writes its leave sums into the old file, restarts, and starts a new one.
  old.append(sumLine({ drv: { m: 20 }, u: 'bob', why: 'leave' }) + sumLine({ drv: { m: 3 }, u: 'cy', why: 'leave' }));
  dir.file(newName).append(sumLine({ drv: { m: 5 }, u: 'dee' }));
  const r = await runOnce(dir, db);
  assertEquals(db.total, 128, 'the old tail (23) and the new file (5) both count');
  assertEquals(db.cursor?.file_name, newName);
  assertEquals(r.state.queue.map((q) => q.file), [newName], 'the drained file left the queue');
  // And the old tail is never read again.
  const sent = db.sent;
  await runOnce(dir, db);
  assertEquals([db.total, db.sent], [128, sent]);
});

Deno.test('a restart that skipped two files drains them all in order, and a half-written last line in a closed file does not stall', async () => {
  const dir = new FakeDir();
  const names = ['2026-12-19_17-00_OutcastLedger.txt', '2026-12-19_18-00_OutcastLedger.txt', '2026-12-19_19-00_OutcastLedger.txt'];
  dir.file(names[0]).append(sumLine({ drv: { m: 1 } }));
  const db = fakeDb();
  await runOnce(dir, db);
  dir.file(names[0]).append(sumLine({ drv: { m: 10 } }) + sumLine({ drv: { m: 99 } }).slice(0, 25));
  dir.file(names[1]).append(sumLine({ drv: { m: 100 } }));
  dir.file(names[2]).append(sumLine({ drv: { m: 1000 } }));
  await runOnce(dir, db);
  assertEquals(db.total, 1111);
  assertEquals(db.cursor?.file_name, names[2]);
});

Deno.test('a cursor on a file that is gone resumes at the files after it', async () => {
  const dir = new FakeDir();
  dir.file('2026-12-20_10-00_OutcastLedger.txt').append(sumLine({ drv: { m: 5 } }));
  const db = fakeDb();
  db.cursor = { file_name: '2026-12-01_00-00_OutcastLedger.txt', byte_offset: 999_999 };
  await runOnce(dir, db);
  assertEquals([db.sums.size, db.total], [1, 5]);
});

Deno.test('catch-up keeps reading within one call until caught up, and stops at its time budget', async () => {
  const dir = new FakeDir();
  const file = dir.file(FILE);
  let expected = 0;
  for (let i = 0; i < 40; i++) {
    file.append(sumLine({ drv: { m: i + 1 }, u: `p${i}` }));
    expected += i + 1;
  }
  const cfg: TailConfig = { ...CFG, maxReadBytes: 1024 }; // about 4 lines a read
  const db = fakeDb();
  const r = await runOnce(dir, db, cfg);
  assertEquals([db.sums.size, db.total], [40, expected]);
  assert(r.totals.steps >= 4, `several reads in one call, got ${r.totals.steps}`);

  // A budget that runs out stops the loop, and the next call carries on from the cursor.
  const dir2 = new FakeDir();
  const f2 = dir2.file(FILE);
  for (let i = 0; i < 40; i++) f2.append(sumLine({ drv: { m: 1 }, u: `p${i}` }));
  const db2 = fakeDb();
  const session = dir2.session();
  const state = await openLedger(session, db2, cfg);
  let tick = 0;
  const ran = await ledgerCatchUp(session, db2, cfg, state, emptyLedgerTotals(), { budgetMs: 3, now: () => tick++ });
  assert(ran >= 1 && ran <= 3, `budget stopped it, ran ${ran}`);
  assert(db2.sums.size < 40, 'not finished yet');
  await ledgerCatchUp(session, db2, cfg, state, emptyLedgerTotals(), { budgetMs: 10_000 });
  assertEquals(db2.sums.size, 40);
});

Deno.test('a line longer than a whole read is skipped with a note and never stalls the cursor', async () => {
  const dir = new FakeDir();
  const file = dir.file(FILE);
  const cfg: TailConfig = { ...CFG, maxReadBytes: 300 };
  file.append(sumLine({ drv: { m: 4 } }));
  file.append('X'.repeat(1000) + '\n');
  file.append(sumLine({ drv: { m: 6 }, u: 'bob' }));
  const db = fakeDb();
  const r = await runOnce(dir, db, cfg);
  assertEquals(db.total, 10, 'the lines before and after the monster both count');
  assert(r.totals.stats.oversize >= 1 && r.state.note !== null && r.state.note.includes('over-long line'), 'noted');
  assertEquals(db.cursor?.byte_offset, file.bytes.length);
});

Deno.test('lines before the launch instant never reach the database', async () => {
  const dir = new FakeDir();
  const file = dir.file(FILE);
  file.append(sumLine({ t: BEFORE, drv: { m: 9999 } }) + sumLine({ drv: { m: 5 } }));
  const db = fakeDb();
  const r = await runOnce(dir, db);
  assertEquals([db.sums.size, db.total, r.totals.stats.beforeFloor], [1, 5, 1]);
  // The cursor still passed the old line, so it is not read again.
  assertEquals(db.cursor?.byte_offset, file.bytes.length);
});

Deno.test('only the counters are written: no position, weapon or other column', async () => {
  const dir = new FakeDir();
  dir.file(FILE).append(sumLine({ drv: { m: 5 }, x: 1, y: 2, kw: { 'Base.Axe': 1 }, dmg: { A: { n: 1, s: 1 } } }));
  const db = fakeDb();
  await runOnce(dir, db);
  const row = [...db.sums.values()][0];
  assertEquals(Object.keys(row).sort(), [
    'active_s', 'drive_m', 'file_name', 'fish', 'forage', 'healed', 'hunted', 'line_offset', 'server_id', 't', 'towns', 'username',
  ]);
});

Deno.test('before 055 the step does nothing, moves no cursor, and says so', async () => {
  const dir = new FakeDir();
  dir.file(FILE).append(sumLine({ drv: { m: 5 } }));
  const db = fakeDb({ missing: true });
  const r = await runOnce(dir, db);
  assert(r.state.off && r.state.note !== null && r.state.note.includes('055'), 'off with a note');
  assertEquals([db.sums.size, db.cursor], [0, null]);

  // The cursor table answers but ledger_apply is missing: stand down, cursor untouched.
  const db2 = fakeDb();
  db2.rpc = () => Promise.reject(new Error('rpc: 404 {"code":"PGRST202"}'));
  const r2 = await runOnce(dir, db2);
  assert(r2.state.off, 'off');
  assertEquals(db2.cursor, null);
});

Deno.test('no Ledger file is a note, not an error', async () => {
  const dir = new FakeDir();
  const db = fakeDb();
  const r = await runOnce(dir, db);
  assert(r.state.queue.length === 0 && r.state.note !== null && !r.state.off, 'note only');
});

Deno.test('rows carry the key and an ISO time', () => {
  const rows = buildLedgerRows([{ username: 'a', t: AFTER, driveM: 1, fish: 0, hunted: 0, forage: 0, activeS: 0, healed: 0, towns: [], clamped: [], offset: 42 }], 's', 'f.txt');
  assertEquals(rows[0].line_offset, 42);
  assertEquals(rows[0].t, new Date(AFTER).toISOString());
});
