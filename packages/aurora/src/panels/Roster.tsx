import type { PlayerPublic } from '../data/types'

/** Text list of who is online. Also the accessible alternative to the map markers. Names are
 * usernames only (owner decision 2026-12-19), sorted alphabetically. */
export function RosterPanel({ profiles, error }: { profiles: PlayerPublic[]; error: string | null }) {
  const online = profiles
    .filter((p) => p.online)
    .map((p) => ({ p, name: p.username }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <section className="panel" aria-labelledby="roster-h">
      <h2 id="roster-h">Online now <span className="count">({online.length})</span></h2>
      {error ? <p className="note error">{error}</p> : null}
      {!error && online.length === 0 ? <p className="note">Nobody is online.</p> : null}
      <ul className="roster">
        {online.map(({ p, name }) => (
          <li key={`${p.server_id}/${p.username}`}>
            <span className="name">{name}</span>
            {p.hours_survived != null ? <span className="meta">{Math.floor(p.hours_survived)} h survived</span> : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
