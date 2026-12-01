/**
 * OutcastPays Installer: the one-click PAYDAY 2 installer for the crew (SuperBLT and Outcast Big
 * Lobby). Shown at /pays.
 *
 * The zip is served from this site (packages/web/public/downloads/, copied to /downloads/ at the
 * repo root on deploy). Its source lives in the owner's OutcastPays-Installer folder
 * (_LOCAL/PAYDAY2/OutcastPays-Installer in the DystopianOutcasts clone), built by its
 * build-installer.sh.
 *
 * Each new installer build: copy the new zip into public/downloads/ (and the root downloads/ on
 * deploy), update PAYS_VERSION, PAYS_SHA256, PAYS_BYTES and PAYS_DATE from the file, then
 * rebuild and deploy the site. Keep the old zip until no page links to it.
 */

export const PAYS_VERSION = '1.0.01'
/** SHA-256 of the zip below (Get-FileHash, checked 2026-11-30). */
export const PAYS_SHA256 = 'D595DAB823377142B6DDC58A18F9BEF51D716DC6A17B9471647CF32B8E48B113'
export const PAYS_BYTES = 2424873
/** When this build was published, ISO date. */
export const PAYS_DATE = '2026-11-30'

export const PAYS_FILE = `OutcastPaysInstaller-${PAYS_VERSION}.zip`
export const PAYS_DOWNLOAD_PATH = `/downloads/${PAYS_FILE}`
export const PAYS_HASH_COMMAND = `Get-FileHash .\\${PAYS_FILE}`

/** What the zip installs, as shown on the page. */
export const PAYS_CONTENTS = [
  { name: 'SuperBLT 4.0.6-beta', what: 'the mod loader for the 64-bit game (WSOCK32.dll next to PAYDAY2.exe, and its files in mods\\base)' },
  { name: 'Outcast Big Lobby 1.0.01', what: 'lobbies bigger than 4 players, built to stay connected (mods\\OutcastBigLobby)' },
] as const

export const VC_RUNTIME_URL = 'https://aka.ms/vs/17/release/vc_redist.x64.exe'

/** "2.3 MB" */
export function formatPaysMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
