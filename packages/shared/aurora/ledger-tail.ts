// The Ledger tail (season records, migration 055): reads the OutcastLedger log files beside the
// Aurora log with their own cursor, keeps the `sum` lines (ledger.ts) and hands them to
// aurora.ledger_apply, which stores them and adds them to the per-player season totals.
// Runtime-neutral like tail.ts, so the steps are tested with a fake session and database.
//
// Never counted twice, two ways:
//   1. The cursor (aurora.ledger_cursor) only moves to the byte after the last complete line,
//      and only after that step's rows are applied, so a failed step is read again, whole.
//   2. Every raw row's key is (server_id, file_name, line_offset) and ledger_apply adds a line
//      to the totals only when that insert was NEW, in the same transaction. A read that
//      repeats (a cursor lost, a crash between the rows and the cursor, a second run) adds
//      nothing.
//
// A server restart starts a new file. The old file's unread tail (the leave sums written at
// shutdown) is drained first, then the new file is read from byte 0: openLedger queues every
// file from the cursor's file on, oldest first.
//
// Safe before the migration: while aurora.ledger_cursor or ledger_apply does not exist the step
// does nothing, moves no cursor, and reports it as a note, not an error. The first run after
// 055 is applied reads the newest file from its start, so nothing played in the meantime is
// lost (lines before the launch are dropped by ledger.ts either way).

import { chunk, isMissingObjectError, planRead, type CursorState } from './ingest-core.ts';
import { buildLedgerRows, emptyLedgerStats, LEDGER_FILE_SUFFIX, readLedgerChunk, SEASON_2_LAUNCH_MS, type LedgerStats } from './ledger.ts';
import type { TailConfig, TailDb, TailSession } from './tail.ts';

/** Most files drained after a cursor in one run (restarts between two runs are rare). */
export const MAX_QUEUED_FILES = 6;
/** A catch-up call stops after this many steps even with time left. */
export const CATCH_UP_MAX_STEPS = 400;

export interface LedgerTarget {
  file: string;
  path: string;
  cursor: CursorState | null;
}

export interface LedgerTotals {
  steps: number;
  bytes: number;
  rows: number;
  /** Lines the database had not seen yet (the rest were replays). */
  newRows: number;
  stats: LedgerStats;
}

export function emptyLedgerTotals(): LedgerTotals {
  return { steps: 0, bytes: 0, rows: 0, newRows: 0, stats: emptyLedgerStats() };
}

/** The run's view of the Ledger: files to read (oldest first), or why there are none. */
export interface LedgerState {
  /** Oldest first. The head is being read; the rest wait for it to be drained. */
  queue: LedgerTarget[];
  /** A plain-words note for the run summary; null when all is well. Not an error. */
  note: string | null;
  /** The tables are missing (055 not applied): the step does nothing. */
  off: boolean;
}

/** The file being read now, or null. */
export function currentLedgerFile(state: LedgerState): string | null {
  return state.queue[0]?.file ?? null;
}

/** Find the Ledger files and read the cursor. Never throws for a missing file or table. */
export async function openLedger(session: TailSession, db: TailDb, cfg: TailConfig): Promise<LedgerState> {
  const entries = await session.list(cfg.logDir);
  const files = entries
    .filter((e) => !e.isDir && e.name.endsWith(LEDGER_FILE_SUFFIX))
    .map((e) => e.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (files.length === 0) return { queue: [], note: `no ${LEDGER_FILE_SUFFIX} file in ${cfg.logDir}`, off: false };
  let cursorRows: CursorState[];
  try {
    cursorRows = await db.select<CursorState>(
      `ledger_cursor?select=file_name,byte_offset&server_id=eq.${encodeURIComponent(cfg.serverId)}`,
    );
  } catch (err) {
    if (isMissingObjectError(err)) return { queue: [], note: 'ledger_cursor does not exist yet (055 not applied)', off: true };
    throw err;
  }
  const cursor = cursorRows[0] ?? null;
  // Names sort oldest to newest. From the cursor's file on, every file is read in order: a
  // restart between two runs left the old file's tail unread.
  let names = [files[files.length - 1]];
  if (cursor) {
    const at = files.indexOf(cursor.file_name);
    const from = at >= 0 ? files.slice(at) : files.filter((n) => n > cursor.file_name);
    if (from.length > 0) names = from.slice(-MAX_QUEUED_FILES);
  }
  const queue: LedgerTarget[] = names.map((name) => ({
    file: name,
    path: `${cfg.logDir}/${name}`,
    cursor: cursor !== null && cursor.file_name === name ? cursor : null,
  }));
  return { queue, note: null, off: false };
}

/**
 * One read-write-advance step on the head of the queue. Mutates the queue, its cursor, `state.off`
 * and `totals`. Returns true when it did something that may leave more to do (bytes applied, a
 * file drained, an oversize line skipped), false when it is caught up or stood down.
 * `floorMs` is the earliest line time that counts (the Season 2 launch in production).
 */
export async function ledgerStep(
  session: TailSession,
  db: TailDb,
  cfg: TailConfig,
  state: LedgerState,
  totals: LedgerTotals,
  floorMs: number = SEASON_2_LAUNCH_MS,
): Promise<boolean> {
  const target = state.queue[0];
  if (state.off || target === undefined) return false;
  const closed = state.queue.length > 1; // a newer file exists: this one will not grow

  const { size } = await session.stat(target.path);
  const window = planRead(target.cursor, target.file, size, cfg.maxReadBytes);
  if (window.length === 0) {
    if (!closed) return false;
    state.queue.shift(); // drained to its end
    return true;
  }

  const bytes = await session.readRange(target.path, window.offset, window.length);
  const stepStats = emptyLedgerStats();
  const read = readLedgerChunk(bytes, window.offset, floorMs, stepStats);

  if (read.consumed === 0) {
    if (closed) {
      state.queue.shift(); // only a partial last line is left in a file that will never be finished
      return true;
    }
    if (window.length < cfg.maxReadBytes) return false; // a line still being written
    // One line longer than a whole read: it would hold the cursor forever. Skip this window.
    // The rest of that line is read next as a fragment, which is never a valid line.
    const skipTo = window.offset + window.length;
    try {
      await writeCursor(db, cfg, target, skipTo);
    } catch (err) {
      if (isMissingObjectError(err)) return standDown(state, err);
      throw err;
    }
    totals.stats.oversize++;
    state.note = `skipped ${window.length} bytes of one over-long line in ${target.file} at byte ${window.offset}`;
    console.warn(JSON.stringify({ at: 'ledger-oversize', file: target.file, offset: window.offset, bytes: window.length }));
    return true;
  }

  try {
    for (const batch of chunk(buildLedgerRows(read.lines, cfg.serverId, target.file), cfg.batchRows)) {
      const answer = await db.rpc('ledger_apply', { p_server: cfg.serverId, p_rows: batch });
      totals.rows += batch.length;
      const fresh = typeof answer === 'object' && answer !== null && typeof (answer as { new?: unknown }).new === 'number'
        ? (answer as { new: number }).new
        : batch.length;
      totals.newRows += fresh;
    }
    await writeCursor(db, cfg, target, window.offset + read.consumed);
  } catch (err) {
    // 055 not applied after all: stand down, move nothing.
    if (isMissingObjectError(err)) return standDown(state, err);
    throw err;
  }
  // Counted only once the step is applied, so a step that is read again is not counted twice.
  totals.steps++;
  totals.bytes += read.consumed;
  totals.stats.lines += stepStats.lines;
  totals.stats.kept += stepStats.kept;
  totals.stats.beforeFloor += stepStats.beforeFloor;
  totals.stats.skipped += stepStats.skipped;
  totals.stats.clamped += stepStats.clamped;
  if (stepStats.clamped > 0) {
    console.warn(JSON.stringify({ at: 'ledger-clamped', file: target.file, lines: stepStats.clamped }));
  }
  return true;
}

function standDown(state: LedgerState, err: unknown): false {
  state.off = true;
  state.note = `the Ledger tables or ledger_apply do not exist yet (055 not applied): ${String(err).slice(0, 120)}`;
  return false;
}

async function writeCursor(db: TailDb, cfg: TailConfig, target: LedgerTarget, byteOffset: number): Promise<void> {
  await db.upsert('ledger_cursor', [{
    server_id: cfg.serverId,
    file_name: target.file,
    byte_offset: byteOffset,
    updated_at: new Date().toISOString(),
  }], 'server_id');
  target.cursor = { file_name: target.file, byte_offset: byteOffset };
}

export interface CatchUpOptions {
  /** Stop starting steps after this many ms. */
  budgetMs: number;
  now?: () => number;
  floorMs?: number;
}

/**
 * Keep stepping until the Ledger is caught up, the time budget is spent, or CATCH_UP_MAX_STEPS
 * steps have run. Returns the steps run. A run that is cut short continues next run from the
 * cursor; nothing is lost.
 */
export async function ledgerCatchUp(
  session: TailSession,
  db: TailDb,
  cfg: TailConfig,
  state: LedgerState,
  totals: LedgerTotals,
  opts: CatchUpOptions,
): Promise<number> {
  const now = opts.now ?? Date.now;
  const started = now();
  let ran = 0;
  while (!state.off && ran < CATCH_UP_MAX_STEPS && now() - started < opts.budgetMs) {
    const more = await ledgerStep(session, db, cfg, state, totals, opts.floorMs ?? SEASON_2_LAUNCH_MS);
    if (!more) break;
    ran++;
  }
  return ran;
}
