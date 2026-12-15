import { useId } from 'react';
import { Link } from 'react-router-dom';
import { useNow } from '../../hooks/useNow';
import { useSeasonRecords } from '../../hooks/useSeasonRecords';
import { awardCards, NO_ONE, sectionTitle, UNAVAILABLE_LINE, type AwardCard } from '../../lib/seasonRecords';
import {
  countdownText,
  isLaunched,
  NEXT_SEASON,
  PREVIOUS_SEASON,
  RECORDS_HREF,
  SEASON_2_LAUNCH_ISO,
  seasonRecordsHref,
} from '../../lib/season';
import { LocalTime } from '../common/LocalTime';
import { EveryTownBlock } from './EveryTown';
import '../../styles/components/home-sections.css';
import '../../styles/components/season-records.css';
import '../../styles/components/season.css';

// "Season <n> records": sixteen awards for the current world (season_records(), 034, 042 and
// 055), each per-character record all-time and among the living, then the "Visited every town"
// list (055). A saved season without Ledger data shows its ten awards and no list.
// Before the function exists every card reads "No one yet".
//
// Season 2 (owner, 2026-12-01): until the launch instant the section is Season 2's
// teaser -- the ten awards "Up for grabs", when they start counting in the viewer's own
// time, and a link to Season 1's saved records.

export const UP_FOR_GRABS = 'Up for grabs';

/** The award cards. Also used by /records and the season archives. */
export function AwardGrid({ cards, emptyHolder = NO_ONE }: { cards: readonly AwardCard[]; emptyHolder?: string }) {
  return (
    <ul className="season-records">
      {cards.map((card) => (
        <li key={card.key} className={card.holder === NO_ONE ? 'season-card season-card--empty' : 'season-card'}>
          <h3 className="season-card__title">
            <svg className="season-card__icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V17h3v2H8v-2h3v-2.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3V3Zm-1 4v1a2 2 0 0 0 1.2 1.8A5 5 0 0 1 7 8V7H6Zm12 0h-1v1c0 .6-.1 1.2-.2 1.8A2 2 0 0 0 18 8V7Z"
              />
            </svg>
            {card.title}
          </h3>
          <p className="season-card__holder">{card.holder === NO_ONE ? emptyHolder : card.holder}</p>
          {card.value && <p className="season-card__value">{card.value}</p>}
          {card.detail && <p className="season-card__detail">{card.detail}</p>}
          {card.mapHref && (
            <a className="season-card__link" href={card.mapHref}>
              See on the map
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Before the launch: Season 2's awards, empty, and when they start. */
export function NextSeasonRecords({ now }: { now: Date }) {
  const titleId = useId();
  return (
    <section className="home-section home-section--alt" aria-labelledby={titleId}>
      <div className="home-section__inner">
        <h2 className="home-section__title" id={titleId}>
          Season {NEXT_SEASON} records
        </h2>
        <p className="home-section__lead">
          New records begin when Season {NEXT_SEASON} opens: <LocalTime at={SEASON_2_LAUNCH_ISO} showEastern /> ({countdownText(now)}). Every
          award below is up for grabs.
        </p>
        <AwardGrid cards={awardCards(null)} emptyHolder={UP_FOR_GRABS} />
        <EveryTownBlock data={null} />
        <p className="season-next__links">
          <Link className="home-section__more-link" to={seasonRecordsHref(PREVIOUS_SEASON)}>
            See Season {PREVIOUS_SEASON}&apos;s records
          </Link>
        </p>
      </div>
    </section>
  );
}

export function SeasonRecords() {
  const now = useNow();
  if (!isLaunched(now)) return <NextSeasonRecords now={now} />;
  return <LiveSeasonRecords />;
}

/** The season being played, from the server. Also the top of /records after the launch. */
export function LiveSeasonRecords({ linkToRecords = true }: { linkToRecords?: boolean }) {
  const { records, unavailable } = useSeasonRecords();
  const titleId = useId();

  return (
    <section className="home-section home-section--alt" aria-labelledby={titleId}>
      <div className="home-section__inner">
        <h2 className="home-section__title" id={titleId}>
          {sectionTitle(records?.worldSeq)}
        </h2>
        <p className="home-section__lead">Records for the current season; a wipe starts a new one.</p>
        <AwardGrid cards={awardCards(records)} />
        <EveryTownBlock data={records?.everyTown ?? null} />
        {unavailable && <p className="home-section__note">{UNAVAILABLE_LINE}</p>}
        {linkToRecords && (
          <p className="season-next__links">
            <Link className="home-section__more-link" to={RECORDS_HREF}>
              Every season&apos;s records
            </Link>
          </p>
        )}
      </div>
    </section>
  );
}
