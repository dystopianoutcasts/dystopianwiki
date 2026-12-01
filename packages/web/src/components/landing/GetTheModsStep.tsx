import { collectionLinks, DISCORD_URL, SEASON_COLLECTION_ID } from '../../lib/links';
import { isLaunched } from '../../lib/season';

// Step 1 of "Join in three steps": the Workshop collection (owner, 2026-10-03). The
// web page is the primary link, since a steam:// link does nothing without Steam
// installed; the app link opens the same page inside the Steam client, already
// signed in, which the browser page is not. No hooks, so it renders in a test.
//
// Season 2 (owner, 2026-12-01): until its collection exists (SEASON_COLLECTION_ID is
// null) the step says "Coming soon" and links nothing, and hides the item count, which
// is still Season 1's.

export function GetTheModsStep({
  workshop,
  collectionId = SEASON_COLLECTION_ID,
  launched = isLaunched(new Date()),
}: {
  workshop: number | null;
  collectionId?: string | null;
  /** Past Season 2's launch instant: the wait is no longer "before it opens". */
  launched?: boolean;
}) {
  if (collectionId === null) {
    return (
      <li className="home-step">
        <span className="home-step__number" aria-hidden="true">1</span>
        <h3 className="home-step__title">Get the mods</h3>
        <p>
          <span className="home-step__badge">Coming soon</span>
        </p>
        <p>
          {launched
            ? 'The Steam Workshop collection for Season 2 is not up here yet. Our Discord has the link.'
            : 'The Steam Workshop collection for Season 2 is not up yet. It goes up here, and on our Discord, before Season 2 opens.'}
        </p>
        <p className="home-step__detail">
          <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer">
            {launched ? 'Get the collection link on Discord' : 'Get told on Discord when it is up'}
          </a>
        </p>
      </li>
    );
  }

  const { web, app } = collectionLinks(collectionId);
  return (
    <li className="home-step">
      <span className="home-step__number" aria-hidden="true">1</span>
      <h3 className="home-step__title">Get the mods</h3>
      <p>
        Subscribe to our Steam Workshop collection so the game downloads every mod the server runs
        {workshop !== null ? ` (${workshop} Workshop items)` : ''}.
      </p>
      <p className="home-step__detail home-step__links">
        <a href={web} target="_blank" rel="noopener noreferrer">
          Open the collection on Steam
        </a>
        <a href={app}>Open in the Steam app (needs Steam on this PC)</a>
      </p>
      <p className="home-step__detail">
        On the collection page, press <strong>Subscribe to all</strong>.
      </p>
    </li>
  );
}
