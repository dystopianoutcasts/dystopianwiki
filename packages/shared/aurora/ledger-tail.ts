// The Ledger tail (season records, migration 055): reads the newest
// <stamp>_OutcastLedger.txt beside the Aurora log with its own cursor, keeps the `sum` lines
// (ledger.ts) and writes them to aurora.ledger_sums. Runtime-neutral like tail.ts, so the
// steps are tested with a fake session and a fake database.
//
// Never counted twice, two ways:
//   1. The cursor (aurora.ledger_cursor) only moves to the byte after the last complete line,
//      and only after that step's rows are written, so a failed step is read again, whole.
//   2. Every row's key is (server_id, file_name, line_offset) and it is written with
//      ignore-duplicates, so a read that repeats (a cursor lost, a crash between the rows
//      and the cursor, a second run) writes nothing new.
//
// Safe before the migration: while aurora.ledger_cursor or ledger_sums does not exist the
// step does nothing, moves no cursor, and reports it as a note, not an error. The first run
// after 055 is applied reads the newest file from its start, so nothing played in the
// meantime is lost (lines before the launch are dropped by ledger.ts either way).

import { chunk, isMissingObjectError, planRead, type CursorState } from './ingest-core.ts';
import { buildLedgerRows, emptyLedgerStats, LEDGER_FILE_SUFFIX, readLedgerChunk, SEASON_2_LAUNCH_MS, type LedgerStats } from './ledger.ts';
import type { TailConfig, TailDb, TailSession } from './tail.ts';

export interface LedgerTarget {
  file: string;
  path: string;
  cursor: CursorState | null;
}

export interface LedgerTotals {
  steps: number;
  bytes: number;
  rows: number;
  stats: LedgerStats;
}

export function emptyLedgerTotals(): LedgerTotals {
  return { steps: 0, bytes: 0, rows: 0, stats: emptyLedgerStats() };
}

/** The run's view of the Ledger: a target to read, or why there is none. */
export interface LedgerState {
  target: LedgerTarget | null;
  /** A plain-words note for the run summary; null when all is well. Not an error. */
  note: string | null;
  /** The tables are missing (055 not applied): the step does nothing. */
  off: boolean;
}

/** Find the newest Ledger file and read the cursor. Never throws for a missing file or table. */
export async function openLedger(session: TailSession, db: TailDb, cfg: TailConfig): Promise<LedgerState> {
  const entries = await session.list(cfg.logDir);
  const newest = entries
    .filter((e) => !e.isDir && e.name.endsWith(LEDGER_FILE_SUFFIX))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .at(-1);
  if (!newest) return { target: null, note: `no ${LEDGER_FILE_SUFFIX} file in ${cfg.logDir}`, off: false };
  let cursorRows: CursorState[];
  try {
    cursorRows = await db.select<CursorState>(
      `ledger_cursor?select=file_name,byte_offset&server_id=eq.${encodeURIComponent(cfg.serverId)}`,
    );
  } catch (err) {
    if (isMissingObjectError(err)) return { target: null, note: 'ledger_cursor does not exist yet (055 not applied)', off: true };
    throw err;
  }
  return {
    target: { file: newest.name, path: `${cfg.logDir}/${newest.name}`, cursor: cursorRows[0] ?? null },
    note: null,
    off: false,
  };
}

/**
 * One read-write-advance step. Mutates `state.target.cursor`, `state.off` and `totals`.
 * `floorMs` is the earliest line time that counts (the Season 2 launch in production).
 */
export async function ledgerStep(
  session: TailSession,
  db: TailDb,
  cfg: TailConfig,
  state: LedgerState,
  totals: LedgerTotals,
  floorMs: number = SEASON_2_LAUNCH_MS,
): Promise<void> {
  const target = state.target;
  if (state.off || target === null) return;

  const { size } = await session.stat(target.path);
  const window = planRead(target.cursor, target.file, size, cfg.maxReadBytes);
  if (window.length === 0) return;

  const bytes = await session.readRange(target.path, window.offset, window.length);
  const stepStats = emptyLedgerStats();
  const read = readLedgerChunk(bytes, window.offset, floorMs, stepStats);
  if (read.consumed === 0) return;

  try {
    for (const batch of chunk(buildLedgerRows(read.lines, cfg.serverId, target.file), cfg.batchRows)) {
      await db.upsert('ledger_sums', batch, 'server_id,file_name,line_offset', { ignoreDuplicates: true });
      totals.rows += batch.length;
    }
    const byteOffset = window.offset + read.consumed;
    await db.upsert('ledger_cursor', [{
      server_id: cfg.serverId,
      file_name: target.file,
      byte_offset: byteOffset,
      updated_at: new Date().toISOString(),
    }], 'server_id');
    target.cursor = { file_name: target.file, byte_offset: byteOffset };
  } catch (err) {
    // 055 not applied after all (the cursor read had no table to fail on): stand down, move nothing.
    if (isMissingObjectError(err)) {
      state.off = true;
      state.note = 'ledger_sums does not exist yet (055 not applied)';
      return;
    }
    throw err;
  }
  // Counted only once the step is written, so a step that is read again is not counted twice.
  totals.steps++;
  totals.bytes += read.consumed;
  totals.stats.lines += stepStats.lines;
  totals.stats.kept += stepStats.kept;
  totals.stats.beforeFloor += stepStats.beforeFloor;
  totals.stats.skipped += stepStats.skipped;
}
