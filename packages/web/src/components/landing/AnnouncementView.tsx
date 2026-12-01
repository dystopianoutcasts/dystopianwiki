import type { ReactNode } from 'react';
import { DISCORD_URL, JOIN_PATH } from '../../lib/links';
import {
  countdownText,
  isLaunched,
  NEXT_SEASON,
  PREVIOUS_SEASON,
  RECORDS_HREF,
  SEASON_2_LAUNCH_EASTERN,
  SEASON_2_LAUNCH_ISO,
  seasonRecordsHref,
} from '../../lib/season';

// The Season 2 announcement's markup (AnnouncementsSection.tsx owns the clock and the
// styles). No hooks and no CSS imports, so it renders in a test (AnnouncementsSection.test.ts).
// Links inside the site come through `siteLink`, so the page can pass the router's Link
// (no full reload) while the test, where react-router cannot load, gets a plain <a>.

export type SiteLink = (to: string, className: string, children: ReactNode) => ReactNode;

const plainLink: SiteLink = (to, className, children) => (
  <a href={to} className={className}>
    {children}
  </a>
);

const BOONE = '/assets/branding/boone/boone-512.png';

export function AnnouncementView({ now, localTime, siteLink = plainLink }: { now: Date; localTime: string; siteLink?: SiteLink }) {
  const live = isLaunched(now);
  return (
    <section className="mascot-callout mascot-callout--winner announce" aria-labelledby="announce-title">
      <div className="mascot-callout__inner mascot-callout__inner--winner">
        <img src={BOONE} alt="Boone, our mascot, in his flight helmet and goggles" className="mascot-callout__winner-art" width={512} height={512} />
        <div className="mascot-callout__text">
          <p className="mascot-callout__kicker">{live ? 'Now open' : 'Announcement'}</p>
          <h2 id="announce-title" className="mascot-callout__title">
            {live ? `Season ${NEXT_SEASON} is live` : `Season ${NEXT_SEASON} is coming`}
          </h2>
          {live ? (
            <p className="mascot-callout__description">
              A new map, new records and a fresh start. Season {NEXT_SEASON} opened{' '}
              <time dateTime={SEASON_2_LAUNCH_ISO}>{localTime}</time>.
            </p>
          ) : (
            <>
              <p className="mascot-callout__description">
                An exciting and dynamic new season, on a brand new map. The doors open:
              </p>
              <p className="announce__when">
                <time dateTime={SEASON_2_LAUNCH_ISO}>{localTime}</time>
                {localTime !== SEASON_2_LAUNCH_EASTERN && <span className="announce__zone"> (your time)</span>}
              </p>
              <p className="announce__countdown" aria-live="off">
                {countdownText(now)}
              </p>
              <p className="announce__note">
                Announced for {SEASON_2_LAUNCH_EASTERN}. Season {PREVIOUS_SEASON}&apos;s records are saved for good.
              </p>
            </>
          )}
          <div className="announce__actions">
            {live ? (
              <>
                {siteLink(JOIN_PATH, 'mascot-callout__button', 'How to join')}
                {siteLink(RECORDS_HREF, 'announce__secondary', `Season ${NEXT_SEASON} records`)}
              </>
            ) : (
              <>
                {siteLink(seasonRecordsHref(PREVIOUS_SEASON), 'mascot-callout__button', `See Season ${PREVIOUS_SEASON}'s records`)}
                <a href={DISCORD_URL} className="announce__secondary" target="_blank" rel="noopener noreferrer">
                  Join our Discord
                </a>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
