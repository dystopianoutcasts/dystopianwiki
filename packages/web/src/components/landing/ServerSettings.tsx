import { useId } from 'react';
import { useHomeSummary } from '../../hooks/useHomeSummary';
import { useNow } from '../../hooks/useNow';
import { cleanWelcome, settingRows, TBD } from '../../lib/homeSummary';
import { countdownText, isLaunched, NEXT_SEASON, SEASON_2_LAUNCH_ISO } from '../../lib/season';
import { LocalTime } from '../common/LocalTime';

// "How this world plays": the server's own settings and sandbox options, read from
// its settings files by the ingest (027) and labelled with the game's own words.
//
// Season 2 (owner, 2026-12-01): until the launch instant the section says how Season 2
// will be set up -- a new map, its settings posted at launch -- instead of the Season 1
// server's settings. From the launch it reads the new server's own settings again.

export function ServerSettings() {
  const now = useNow();
  const titleId = useId();
  if (!isLaunched(now)) {
    return (
      <section className="home-section" aria-labelledby={titleId}>
        <div className="home-section__inner">
          <h2 className="home-section__title" id={titleId}>
            How Season {NEXT_SEASON} plays
          </h2>
          <p className="home-section__lead">
            Season {NEXT_SEASON} runs on a brand new map. Its settings go up here when the new server opens,{' '}
            <LocalTime at={SEASON_2_LAUNCH_ISO} showEastern /> ({countdownText(now)}), read straight from the server itself.
          </p>
        </div>
      </section>
    );
  }
  return <LiveServerSettings titleId={titleId} />;
}

function LiveServerSettings({ titleId }: { titleId: string }) {
  const { summary } = useHomeSummary();
  const welcome = cleanWelcome(summary?.settings.ServerWelcomeMessage);

  return (
    <section className="home-section" aria-labelledby={titleId}>
      <div className="home-section__inner">
        <h2 className="home-section__title" id={titleId}>
          How this world plays
        </h2>
        {welcome && <blockquote className="home-welcome">{welcome}</blockquote>}
        <dl className="home-settings">
          {settingRows(summary).map((row) => (
            <div key={row.label} className={row.value === TBD ? 'home-setting home-setting--tbd' : 'home-setting'}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        {summary?.configUpdatedAt && (
          <p className="home-section__note">
            Read from the server&apos;s own settings {summary.configUpdatedAt.toLocaleString()}.
          </p>
        )}
      </div>
    </section>
  );
}
