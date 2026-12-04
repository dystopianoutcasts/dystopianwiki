/**
 * Outcast Overseer (formerly ServerBuddy): the admins' Windows program for managing our game servers from outside
 * (status, logs, console, restarts, stats, settings, mods, players, Java mod approvals, Outcast Overclock setup, files).
 * Downloaded only from the admin dashboard (/admin), never from a public link. Source and release builds:
 * `TOOLS\OutcastOverseer\` in the DystopianOutcasts repo.
 *
 * The file lives in the private Storage bucket `admin-tools` (migration 047). Storage gives a
 * signed link only to a website admin, so nothing here is a secret: the version, size and hash
 * only let an admin check the file they got.
 *
 * Each new release: upload OutcastOverseer-<version>.exe to `admin-tools/serverbuddy/` from the
 * Supabase dashboard's Storage page, then update SERVERBUDDY_VERSION, SERVERBUDDY_SHA256,
 * SERVERBUDDY_BYTES and SERVERBUDDY_DATE here, rebuild and deploy the site. The constant names and
 * the bucket folder keep the old ServerBuddy name; only people-facing text says Outcast Overseer.
 */

export const OVERSEER_NAME = 'Outcast Overseer'
export const SERVERBUDDY_VERSION = '0.7.06'
/** SHA-256 of OutcastOverseer-0.7.06.exe (Overseer commit 07a5820, built 2026-12-01). Changes since 0.6.10 include:
 * - The new name, Outcast Overseer (0.7.01), with its own install command that keeps the previous copy.
 * - Java mod approvals before each restart, approve-ahead from our own copies, and a preflight that says whether every
 *   Java mod is the newest, on the server and loaded.
 * - New World (the old save is set aside, never deleted) and the KnoxIDE test-only server hook.
 * - Unlisted Workshop items checked against this PC's Steam and the Workshop page. */
export const SERVERBUDDY_SHA256 = '04815677C94C05DCBB83C6DDE7CA712B49DC592A245CA69A0B1A8C375EA75287'
export const SERVERBUDDY_BYTES = 17403904
/** When this build was made, ISO date. */
export const SERVERBUDDY_DATE = '2026-12-01'

export const SERVERBUDDY_BUCKET = 'admin-tools'
export const SERVERBUDDY_FILE = `OutcastOverseer-${SERVERBUDDY_VERSION}.exe`
/** The object's path inside the bucket. */
export const SERVERBUDDY_OBJECT = `serverbuddy/${SERVERBUDDY_FILE}`
/** How long a signed download link lasts. Long enough to start a download, short enough not to share. */
export const SERVERBUDDY_LINK_SECONDS = 60
