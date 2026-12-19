import { EMPTY_LINE, ERROR_FIRST_LINE, ERROR_LINE, LOADING_LINE, rowParts, type AchievementItem } from '../../lib/achievements';
import type { NameMode } from '../../lib/nameMode';

// The "Latest achievements" section's markup (migration 056). No hooks and no style imports, so it
// renders in a test (achievements.test.ts); LatestAchievements.tsx owns the data, the clock, the
// name mode and the announcement. All text is rendered as React text, never as HTML.
//
// Accessibility: a semantic ordered list (newest first); only the newest arrival is read out,
// politely, through one small live region (never the whole list); the relative time is a <time>
// element with the exact instant as its title; nothing relies on colour.

export interface LatestAchievementsViewProps {
  /** The id of the section's heading. */
  titleId: string;
  items: readonly AchievementItem[] | null;
  mode: NameMode;
  now: Date;
  loading: boolean;
  /** The last refresh failed; `items` is the last good list, when there is one. */
  failed: boolean;
  /** The newest arrival's sentence for screen readers; '' when there is none. */
  announcement: string;
}

/** No hooks, so it renders in a test. LatestAchievements owns the data, the clock and the name mode. */
export function LatestAchievementsView({ titleId, items, mode, now, loading, failed, announcement }: LatestAchievementsViewProps) {
  return (
    <section className="home-section" aria-labelledby={titleId}>
      <div className="home-section__inner">
        <h2 className="home-section__title" id={titleId}>
          Latest achievements
        </h2>
        <p className="home-section__lead">The newest awards survivors have unlocked this season. This list updates by itself.</p>

        {items === null && loading && <p className="home-section__note">{LOADING_LINE}</p>}
        {items === null && !loading && failed && <p className="home-section__note">{ERROR_FIRST_LINE}</p>}
        {items !== null && items.length === 0 && <p className="home-section__empty">{EMPTY_LINE}</p>}

        {items !== null && items.length > 0 && (
          <ol className="ach-feed" aria-label="Latest achievements, newest first">
            {items.map((item) => {
              const parts = rowParts(item, mode, now);
              return (
                <li className="ach-feed__row" key={item.key}>
                  <span className="ach-feed__who">{parts.who}</span>
                  <span className="ach-feed__what">
                    {' unlocked '}
                    <strong>{parts.what}</strong>
                  </span>{' '}
                  <time className="ach-feed__when" dateTime={item.at.toISOString()} title={item.at.toLocaleString()}>
                    {parts.when}
                  </time>
                </li>
              );
            })}
          </ol>
        )}

        {items !== null && failed && <p className="home-section__note">{ERROR_LINE}</p>}

        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </p>
      </div>
    </section>
  );
}
