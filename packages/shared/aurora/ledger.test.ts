// Run with: deno test packages/shared/aurora/ledger.test.ts
// The OutcastLedger reader and its tail step (season records, migration 055).
import { buildLedgerRows, LEDGER_TOWNS, parseLedgerLine, readLedgerChunk, SEASON_2_LAUNCH_MS } from './ledger.ts';
import { emptyLedgerTotals, ledgerStep, openLedger } from './ledger-tail.ts';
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
    });
    // No position, weapon, damage or session field is carried.
    assertEquals(Object.keys(r.sum).sort(), ['activeS', 'driveM', 'fish', 'forage', 'healed', 'hunted', 't', 'towns', 'username']);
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

Deno.test('the town list is the 13 named towns, not the wilds or the region', () => {
  assertEquals(LEDGER_TOWNS.length, 13);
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
// The tail step: cursor and idempotent rows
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

function fakeSession(file: FakeFile): TailSession {
  return {
    list: () => Promise.resolve([{ name: 'x_Aurora.txt', isDir: false }, { name: FILE, isDir: false }]),
    stat: () => Promise.resolve({ size: file.bytes.length }),
    readRange: (_p: string, offset: number, length: number) => Promise.resolve(file.bytes.slice(offset, offset + length)),
  };
}

/** A database with the 055 tables: ledger_sums keeps the first row for a key, like ignore-duplicates. */
function fakeDb(opts: { missing?: boolean } = {}): TailDb & { sums: Map<string, Row>; cursor: Row | null; sent: number } {
  const db = {
    sums: new Map<string, Row>(),
    cursor: null as Row | null,
    sent: 0,
    select: <T>() => {
      if (opts.missing) return Promise.reject(new Error('select: 404 {"code":"PGRST205","message":"Could not find the table"}'));
      return Promise.resolve((db.cursor ? [db.cursor] : []) as T[]);
    },
    upsert: (table: string, rows: Row[], _onConflict: string, o?: { ignoreDuplicates?: boolean }) => {
      if (opts.missing) return Promise.reject(new Error('upsert: 404 {"code":"PGRST205","message":"Could not find the table"}'));
      if (table === 'ledger_cursor') db.cursor = rows[0];
      else if (table === 'ledger_sums') {
        assert(o?.ignoreDuplicates === true, 'ledger_sums must be written with ignore-duplicates');
        for (const r of rows) {
          db.sent++;
          const key = `${r.server_id}|${r.file_name}|${r.line_offset}`;
          if (!db.sums.has(key)) db.sums.set(key, r);
        }
      } else throw new Error(`unexpected table ${table}`);
      return Promise.resolve();
    },
    patch: () => Promise.resolve(),
    delete: () => Promise.resolve(),
    rpc: () => Promise.resolve(null),
  };
  return db;
}

function totalDrive(db: { sums: Map<string, Row> }): number {
  let n = 0;
  for (const r of db.sums.values()) n += r.drive_m as number;
  return n;
}

Deno.test('a rerun counts nothing twice: the cursor moves, and a lost cursor still writes no second row', async () => {
  const file = new FakeFile();
  file.append(sumLine({ drv: { m: 100 } }) + sumLine({ drv: { m: 50 }, u: 'bob' }));
  const db = fakeDb();
  const session = fakeSession(file);

  // Run 1.
  let state = await openLedger(session, db, CFG);
  await ledgerStep(session, db, CFG, state, emptyLedgerTotals());
  assertEquals([db.sums.size, totalDrive(db)], [2, 150]);

  // Run 2: a new run loads the cursor from the database and reads nothing.
  state = await openLedger(session, db, CFG);
  const t2 = emptyLedgerTotals();
  await ledgerStep(session, db, CFG, state, t2);
  assertEquals([db.sums.size, totalDrive(db), t2.stats.kept], [2, 150, 0]);

  // The file grows by one line and a half; only the whole line is counted, once.
  const next = sumLine({ drv: { m: 7 } });
  file.append(next + next.slice(0, 30));
  await ledgerStep(session, db, CFG, state, t2);
  assertEquals([db.sums.size, totalDrive(db)], [3, 157]);
  // A second step on the same unchanged file reads nothing at all: the in-memory cursor moved.
  const sentAfterGrowth = db.sent;
  await ledgerStep(session, db, CFG, state, t2);
  assertEquals([db.sums.size, totalDrive(db), db.sent], [3, 157, sentAfterGrowth]);

  // The cursor is lost (a failed write, a restored backup): the bytes are read again, the keys refuse them.
  db.cursor = null;
  const sentBefore = db.sent;
  state = await openLedger(session, db, CFG);
  await ledgerStep(session, db, CFG, state, emptyLedgerTotals());
  assert(db.sent > sentBefore, 'the lines were sent again');
  assertEquals([db.sums.size, totalDrive(db)], [3, 157]);
});

Deno.test('lines before the launch instant never reach the database', async () => {
  const file = new FakeFile();
  file.append(sumLine({ t: BEFORE, drv: { m: 9999 } }) + sumLine({ drv: { m: 5 } }));
  const db = fakeDb();
  const session = fakeSession(file);
  const state = await openLedger(session, db, CFG);
  const totals = emptyLedgerTotals();
  await ledgerStep(session, db, CFG, state, totals);
  assertEquals([db.sums.size, totalDrive(db), totals.stats.beforeFloor], [1, 5, 1]);
  // The cursor still passed the old line, so it is not read again.
  assertEquals(db.cursor?.byte_offset, file.bytes.length);
});

Deno.test('only the counters are written: no position, weapon or other column', async () => {
  const file = new FakeFile();
  file.append(sumLine({ drv: { m: 5 }, x: 1, y: 2, kw: { 'Base.Axe': 1 }, dmg: { A: { n: 1, s: 1 } } }));
  const db = fakeDb();
  const state = await openLedger(fakeSession(file), db, CFG);
  await ledgerStep(fakeSession(file), db, CFG, state, emptyLedgerTotals());
  const row = [...db.sums.values()][0];
  assertEquals(Object.keys(row).sort(), [
    'active_s', 'drive_m', 'file_name', 'fish', 'forage', 'healed', 'hunted', 'line_offset', 'server_id', 't', 'towns', 'username',
  ]);
});

Deno.test('before 055 the step does nothing, moves no cursor, and says so', async () => {
  const file = new FakeFile();
  file.append(sumLine({ drv: { m: 5 } }));
  const db = fakeDb({ missing: true });
  const state = await openLedger(fakeSession(file), db, CFG);
  assert(state.off && state.note !== null && state.note.includes('055'), 'off with a note');
  await ledgerStep(fakeSession(file), db, CFG, state, emptyLedgerTotals());
  assertEquals([db.sums.size, db.cursor], [0, null]);

  // The cursor table answers but the sums table is missing: stand down, cursor untouched.
  const db2 = fakeDb();
  const real = db2.upsert;
  db2.upsert = (t, r, c, o) => (t === 'ledger_sums' ? Promise.reject(new Error('upsert: 404 {"code":"PGRST205"}')) : real(t, r, c, o));
  const state2 = await openLedger(fakeSession(file), db2, CFG);
  await ledgerStep(fakeSession(file), db2, CFG, state2, emptyLedgerTotals());
  assert(state2.off, 'off');
  assertEquals(db2.cursor, null);
});

Deno.test('no Ledger file is a note, not an error', async () => {
  const session: TailSession = { list: () => Promise.resolve([{ name: 'a_Aurora.txt', isDir: false }]), stat: () => Promise.reject(new Error('x')), readRange: () => Promise.reject(new Error('x')) };
  const state = await openLedger(session, fakeDb(), CFG);
  assert(state.target === null && state.note !== null && !state.off, 'note only');
  await ledgerStep(session, fakeDb(), CFG, state, emptyLedgerTotals());
});

Deno.test('the newest Ledger file is the one read, and a new file starts from byte zero', async () => {
  const file = new FakeFile();
  file.append(sumLine({ drv: { m: 5 } }));
  const db = fakeDb();
  db.cursor = { file_name: '2026-12-01_00-00_OutcastLedger.txt', byte_offset: 999_999 };
  const session = fakeSession(file);
  const state = await openLedger(session, db, CFG);
  assertEquals(state.target?.file, FILE);
  await ledgerStep(session, db, CFG, state, emptyLedgerTotals());
  assertEquals([db.sums.size, totalDrive(db)], [1, 5]);
});

Deno.test('rows carry the key and an ISO time', () => {
  const rows = buildLedgerRows([{ username: 'a', t: AFTER, driveM: 1, fish: 0, hunted: 0, forage: 0, activeS: 0, healed: 0, towns: [], offset: 42 }], 's', 'f.txt');
  assertEquals(rows[0].line_offset, 42);
  assertEquals(rows[0].t, new Date(AFTER).toISOString());
});
