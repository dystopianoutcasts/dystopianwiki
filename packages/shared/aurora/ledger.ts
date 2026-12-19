// Pure reader for the OutcastLedger log (season records, migration 055). No I/O, no Deno
// APIs: the ingest function and the tests share it.
//
// The server mod OutcastLedger writes Logs/<stamp>_OutcastLedger.txt beside the Aurora log.
// Each line is  [PZ prefix groups] M1 {json} .  The file is admin-only and holds positions on
// other line kinds, so this reader keeps `sum` lines ONLY and, of those, only the counters
// below. Nothing else (positions, names of weapons, deaths, bites) is read into any value.
//
// A `sum` line is one player's counters for one window (5 real minutes, or a leave or a
// death), as deltas that the mod resets after each line:
//   u      username            t     real time of the line, epoch ms
//   win    window, wall seconds  gap  seconds of the window the server was frozen (optional)
//   sess   active seconds of the WHOLE VISIT so far: not a delta, never summed
//   drv    { m }               meters driven as the driver
//   world  { fish, hunt, forage, ... }
//   heal   { "<kind>:<Part>": n }  injuries healed (the mod is being given this category)
//   tw     { "<town>": samples }   about one sample per minute spent in that town
//   twin   { "<town>": entries }   times the player ENTERED a town: not used (it misses a
//                                  player who spent a whole window in a town they were
//                                  already in; `tw` means "was in this town")
//
// Active seconds of a window are win - gap, the same figure the mod's own hooks use.

import type { Row } from './ingest-core.ts';

/** Log files are named <stamp>_OutcastLedger.txt; the stamp sorts oldest to newest. */
export const LEDGER_FILE_SUFFIX = '_OutcastLedger.txt';

/**
 * The Season 2 launch, 2026-12-19 12:00 Eastern = 17:00 UTC, as epoch ms. A line stamped before
 * it is never counted (an admin playing before the launch contributes nothing). Same instant
 * as SEASON_2_LAUNCH_ISO in packages/web/src/lib/season.ts and aurora.ledger_launch() in 055.
 */
export const SEASON_2_LAUNCH_MS = Date.parse('2026-12-19T17:00:00Z');

/**
 * The named towns of the Season 2 world, in the order of the mod's LG_Towns.lua (T.NAMED,
 * OutcastLedger 0.4.02): TOWNS (8 Kentucky towns), SPAWN_TOWNS (5), then MAP_TOWNS (the added maps'
 * 4 towns and Prince Edward Island's 6). "The wilds" and the region "south of Echo Creek" are not
 * towns. Keep in step with aurora.ledger_towns() (migration 057) and SEASON_TOWNS in the web app.
 */
export const LEDGER_TOWNS: readonly string[] = [
  'Louisville', 'Muldraugh', 'March Ridge', 'Riverside', 'West Point', 'Jefferson', 'Rosewood', 'Valley Station',
  'Echo Creek', 'Irvington', 'Brandenburg', 'Ekron', 'Fallas Lake',
  'Taylorsville', 'Haven Fall', 'Dawn Town', 'Raccoon City',
  'Charlottetown', 'Summerside', 'Kensington', 'Alberton', 'Montague', 'Souris',
];

/** One kept `sum` line. Every counter is a whole number >= 0. */
export interface LedgerSum {
  username: string;
  /** Epoch ms from the line's `t`. */
  t: number;
  driveM: number;
  fish: number;
  hunted: number;
  forage: number;
  activeS: number;
  healed: number;
  /** Named towns (LEDGER_TOWNS) whose `tw` counter was above zero, in LEDGER_TOWNS order. */
  towns: string[];
  /** Counters this line carried over their cap (LEDGER_CAPS) and were clamped to it. Empty for a normal line. */
  clamped: string[];
}

/** A kept line and where it sits in the file. */
export interface LedgerLine extends LedgerSum {
  /** Byte offset of the line's first byte in the file. */
  offset: number;
}

export interface LedgerStats {
  /** Complete lines read. */
  lines: number;
  /** `sum` lines kept. */
  kept: number;
  /** `sum` lines older than the launch instant (or the floor), ignored. */
  beforeFloor: number;
  /** `sum` lines with nothing to count, or that are malformed. */
  skipped: number;
  /** Kept lines with at least one counter clamped to its cap. */
  clamped: number;
  /** Lines longer than a whole read, skipped so the cursor can pass them (ledger-tail.ts). */
  oversize: number;
}

export function emptyLedgerStats(): LedgerStats {
  return { lines: 0, kept: 0, beforeFloor: 0, skipped: 0, clamped: 0, oversize: 0 };
}

const LINE = /^\s*(?:\[[^\]]*\]\s*)*M1\s+(\{.*\})\s*\.?\s*$/;
const MAX_COUNT = 2_000_000_000;

/**
 * Plausibility caps for ONE sum line, in one place (owner review, 2026-12-15). A window is about
 * 5 real minutes, or shorter (a leave or a death). A counter over its cap is clamped to the cap
 * and the line is counted in stats.clamped, so one bad or hostile line cannot become the record.
 * The caps are generous: well above anything a real window produces.
 *   activeS  600 s    twice the window, slack for a late line (win - gap is wall seconds)
 *   driveM   30000 m  5 minutes at 250 km/h is about 21 km
 *   fish     100      per window
 *   hunted   100      per window
 *   forage   300      per window
 *   healed   100      per window (all kinds and parts together)
 */
export const LEDGER_CAPS = { activeS: 600, driveM: 30_000, fish: 100, hunted: 100, forage: 300, healed: 100 } as const;
const NAME_MAX = 64;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A count: a finite number >= 0 under the int range, floored; anything else is 0. */
function count(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return 0;
  return v >= MAX_COUNT ? 0 : Math.floor(v);
}

/**
 * One text line to a kept sum, or why not. `floorMs` is the earliest time that counts; the
 * caller passes SEASON_2_LAUNCH_MS (tests pass others).
 */
export function parseLedgerLine(line: string, floorMs: number): { sum: LedgerSum } | { skip: 'ignored' | 'before-floor' | 'empty' } {
  // Cheap prefilter: the file is mostly other kinds, and JSON.parse is the cost.
  if (!line.includes('"sum"')) return { skip: 'ignored' };
  const m = LINE.exec(line);
  if (!m) return { skip: 'ignored' };
  let raw: unknown;
  try {
    raw = JSON.parse(m[1]);
  } catch {
    return { skip: 'ignored' };
  }
  if (!isObject(raw) || raw.k !== 'sum') return { skip: 'ignored' };

  const u = typeof raw.u === 'string' ? raw.u.trim() : '';
  const t = raw.t;
  if (u === '' || u.length > NAME_MAX || typeof t !== 'number' || !Number.isFinite(t) || t <= 0) return { skip: 'empty' };
  if (t < floorMs) return { skip: 'before-floor' };

  const drv = isObject(raw.drv) ? raw.drv : {};
  const world = isObject(raw.world) ? raw.world : {};
  let healed = 0;
  if (isObject(raw.heal)) for (const v of Object.values(raw.heal)) healed += count(v);

  const tw = isObject(raw.tw) ? raw.tw : {};
  const towns = LEDGER_TOWNS.filter((town) => Object.prototype.hasOwnProperty.call(tw, town) && count(tw[town]) > 0);

  const win = count(raw.win);
  const gap = count(raw.gap);

  const clamped: string[] = [];
  const cap = (name: keyof typeof LEDGER_CAPS, value: number): number => {
    if (value <= LEDGER_CAPS[name]) return value;
    clamped.push(name);
    return LEDGER_CAPS[name];
  };
  const sum: LedgerSum = {
    username: u,
    t: Math.floor(t),
    driveM: cap('driveM', count(drv.m)),
    fish: cap('fish', count(world.fish)),
    hunted: cap('hunted', count(world.hunt)),
    forage: cap('forage', count(world.forage)),
    activeS: cap('activeS', Math.max(0, win - gap)),
    healed: cap('healed', Math.min(MAX_COUNT, healed)),
    towns,
    clamped,
  };
  const any = sum.driveM + sum.fish + sum.hunted + sum.forage + sum.activeS + sum.healed + sum.towns.length;
  return any === 0 ? { skip: 'empty' } : { sum };
}

export interface LedgerChunk {
  lines: LedgerLine[];
  /** Bytes consumed: up to and including the last newline. 0 when the chunk holds no complete line. */
  consumed: number;
  stats: LedgerStats;
}

/**
 * Read the `sum` lines out of the bytes at `baseOffset` of a file. Only complete lines are read;
 * `consumed` ends at the last newline, so the caller moves its cursor there and a partial last
 * line is read again next time, whole. Decoding is per line, so a multi-byte name is never cut.
 */
export function readLedgerChunk(bytes: Uint8Array, baseOffset: number, floorMs: number, stats: LedgerStats = emptyLedgerStats()): LedgerChunk {
  let lastNl = -1;
  for (let i = bytes.length - 1; i >= 0; i--) {
    if (bytes[i] === 0x0a) {
      lastNl = i;
      break;
    }
  }
  if (lastNl === -1) return { lines: [], consumed: 0, stats };

  const decoder = new TextDecoder();
  const lines: LedgerLine[] = [];
  let start = 0;
  for (let i = 0; i <= lastNl; i++) {
    if (bytes[i] !== 0x0a) continue;
    const text = decoder.decode(bytes.subarray(start, i)).replace(/\r$/, '');
    if (text.trim() !== '') {
      stats.lines++;
      const r = parseLedgerLine(text, floorMs);
      if ('sum' in r) {
        stats.kept++;
        if (r.sum.clamped.length > 0) stats.clamped++;
        lines.push({ ...r.sum, offset: baseOffset + start });
      } else if (r.skip === 'before-floor') {
        stats.beforeFloor++;
      } else if (r.skip === 'empty') {
        stats.skipped++;
      }
    }
    start = i + 1;
  }
  return { lines, consumed: lastNl + 1, stats };
}

/** The rows for aurora.ledger_sums. The key is (server_id, file_name, line_offset). */
export function buildLedgerRows(lines: LedgerLine[], serverId: string, fileName: string): Row[] {
  return lines.map((l) => ({
    server_id: serverId,
    file_name: fileName,
    line_offset: l.offset,
    username: l.username,
    t: new Date(l.t).toISOString(),
    drive_m: l.driveM,
    fish: l.fish,
    hunted: l.hunted,
    forage: l.forage,
    active_s: l.activeS,
    healed: l.healed,
    towns: l.towns,
  }));
}
