import type { MapDot, NoDotReason, OnlinePlayer } from '../../lib/serverNowDots';

// "Who is on now" under the home page counters (ServerNow.tsx): the heading and every
// online player (T77), shown by username only (owner decision 2026-12-19): a
// button that centres the map when they have a dot, plain text with the reason when
// they do not (dead, or no visible position). The heading carries the count. No hooks, so it renders in a test.

/** Secondary text for a listed player who has no dot (T77). Words, not a colour. */
export const NO_DOT_TEXT: Record<NoDotReason, string> = {
  dead: '(between characters)',
  'no-position': '(no map position)',
};

/** The list in reading order: alphabetical by username (the map's "Online now" roster sorts the same way). */
export function sortOnline(players: OnlinePlayer[]): { player: OnlinePlayer; name: string }[] {
  return players
    .map((player) => ({ player, name: player.username }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function WhoIsOnNow({
  players,
  onShow,
  emptyText,
}: {
  /** Every online player (buildOnlineList), so the count matches the counter. */
  players: OnlinePlayer[];
  onShow: (dot: MapDot) => void;
  emptyText: string;
}) {
  const rows = sortOnline(players);
  return (
    <>
      <div className="home-onnow__head">
        <h3 className="home-onnow__title">Who is on now ({rows.length})</h3>
      </div>
      {rows.length > 0 ? (
        <ul className="home-onnow__list">
          {rows.map(({ player, name }) => {
            const dot = player.dot;
            return (
              <li key={player.id} className="home-onnow__item">
                {dot ? (
                  <button
                    type="button"
                    className="home-onnow__name"
                    aria-label={`Show ${name} on the map`}
                    onClick={() => onShow(dot)}
                  >
                    {name}
                  </button>
                ) : (
                  <span className="home-onnow__plain">
                    {name} <span className="home-onnow__note">{NO_DOT_TEXT[player.noDot ?? 'no-position']}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="home-onnow__empty">{emptyText}</p>
      )}
    </>
  );
}
