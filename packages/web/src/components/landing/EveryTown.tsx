import { useId, useState } from 'react';
import {
  EVERY_TOWN_EMPTY,
  EVERY_TOWN_SHOWN,
  EVERY_TOWN_TITLE,
  everyTownLead,
  formatDate,
  visibleFinishers,
  type EveryTown as EveryTownData,
} from '../../lib/seasonRecords';

// "Visited every town": a list, not an award (owner, 2026-12-15: "towns visited is a list where
// players will join since no one can outdo another"). Everyone who has been in all the named
// towns this season, earliest finisher first, with the day they finished. Built from
// season_records().every_town (migration 055); before that, or with no finisher, a plain line.
// The CSS is imported by SeasonRecords.tsx (every page that shows this imports it), so this file loads in node:test.
// No hooks in EveryTownList: the parent passes the data, so it renders to a string in tests.

export function EveryTownList({
  data,
  titleId,
  expanded = false,
  onToggle,
}: {
  data: EveryTownData | null;
  titleId: string;
  /** True once the viewer asked for every name. */
  expanded?: boolean;
  onToggle?: () => void;
}) {
  const finishers = data?.finishers ?? [];
  const shown = visibleFinishers(finishers, expanded);
  return (
    <div className="every-town">
      <h3 className="every-town__title" id={titleId}>
        {EVERY_TOWN_TITLE}
      </h3>
      <p className="every-town__lead">{everyTownLead(data?.towns)}</p>
      {finishers.length === 0 ? (
        <p className="every-town__empty">{EVERY_TOWN_EMPTY}</p>
      ) : (
        <ul className="every-town__list" aria-labelledby={titleId}>
          {shown.map((f, i) => (
            <li key={`${f.name}-${i}`} className="every-town__item">
              <span className="every-town__name">{f.name}</span>
              {f.t && formatDate(f.t) !== '' && (
                <span className="every-town__date">
                  finished <time dateTime={f.t}>{formatDate(f.t)}</time>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {finishers.length > EVERY_TOWN_SHOWN && (
        <p className="every-town__more">
          <button type="button" className="every-town__button" aria-expanded={expanded} onClick={onToggle}>
            {expanded ? `Show first ${EVERY_TOWN_SHOWN}` : `Show all ${finishers.length}`}
          </button>
        </p>
      )}
    </div>
  );
}

/** The block with its own heading id, for the pages (hooks live here, not in the list). */
export function EveryTownBlock({ data }: { data: EveryTownData | null }) {
  const titleId = useId();
  const [expanded, setExpanded] = useState(false);
  return <EveryTownList data={data} titleId={titleId} expanded={expanded} onToggle={() => setExpanded((v) => !v)} />;
}
