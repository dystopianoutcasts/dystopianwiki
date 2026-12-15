/**
 * RecordsPage (owner, 2026-12-01): every season's records in one place.
 *
 *   /records      the season being played. Before Season 2's launch: Season 2's empty
 *                 awards with the launch time in the viewer's zone, then Season 1's saved
 *                 records. From the launch: the live awards and leaderboard.
 *   /s<n>/records one season. A season that has ended reads its saved copy
 *                 (data/seasons/season-<n>.json, scripts/season-snapshot.ts), never the
 *                 database, which drops an old world's records after a wipe.
 */
import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Layout } from '../components/layout/Layout'
import { SEOHead } from '../components/seo/SEOHead'
import { LocalTime } from '../components/common/LocalTime'
import { AwardGrid, LiveSeasonRecords, NextSeasonRecords } from '../components/landing/SeasonRecords'
import { EveryTownBlock } from '../components/landing/EveryTown'
import { Leaderboard, LeaderboardPanel } from '../components/landing/Leaderboard'
import { useNow } from '../hooks/useNow'
import { formatHoursSurvived } from '../lib/homeSummary'
import { hasSeasonArchive, loadSeasonArchive, type SeasonArchive } from '../lib/seasonArchive'
import { awardCards } from '../lib/seasonRecords'
import { currentSeason, isLaunched, NEXT_SEASON, PREVIOUS_SEASON, RECORDS_HREF, SEASONS, seasonRecordsHref } from '../lib/season'
import '../styles/components/home-sections.css'
import '../styles/components/season.css'

type Load = { state: 'loading' } | { state: 'missing' } | { state: 'ready'; archive: SeasonArchive }

/** A season's saved records: awards, the longest survivors at the save, the leaderboard. */
function ArchivedSeason({ season }: { season: number }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const titleId = useId()
  const survivorsId = useId()

  useEffect(() => {
    let cancelled = false
    setLoad({ state: 'loading' })
    void loadSeasonArchive(season)
      .then((archive) => {
        if (!cancelled) setLoad(archive ? { state: 'ready', archive } : { state: 'missing' })
      })
      .catch(() => {
        if (!cancelled) setLoad({ state: 'missing' })
      })
    return () => {
      cancelled = true
    }
  }, [season])

  if (load.state === 'loading') {
    return (
      <p className="home-section__note" role="status">
        Loading Season {season}&apos;s records.
      </p>
    )
  }
  if (load.state === 'missing') {
    return <p className="home-section__note">Season {season}&apos;s saved records could not be loaded. Try the page again.</p>
  }

  const { archive } = load
  return (
    <>
      <section className="home-section" aria-labelledby={titleId}>
        <div className="home-section__inner">
          <h2 className="home-section__title" id={titleId}>
            Season {season} records
          </h2>
          <p className="records-section__status">
            {archive.final ? (
              <span className="records-status records-status--final">
                Final. Saved {archive.capturedAt ? <LocalTime at={archive.capturedAt} style="date" /> : 'at the close'}
              </span>
            ) : (
              <span className="records-status records-status--live">
                Saved {archive.capturedAt ? <LocalTime at={archive.capturedAt} style="datetime" /> : 'before the close'}. The final copy is
                taken when Season {season} closes.
              </span>
            )}
          </p>
          <p className="home-section__lead">
            Frozen as they stood when they were saved. &quot;Alive now&quot; means alive at that moment.
          </p>
          <AwardGrid cards={awardCards(archive.records, { archive: true })} />
          {archive.records?.hasLedger === true && <EveryTownBlock data={archive.records.everyTown} />}
        </div>
      </section>

      {archive.longest.length > 0 && (
        <section className="home-section home-section--alt" aria-labelledby={survivorsId}>
          <div className="home-section__inner">
            <h2 className="home-section__title" id={survivorsId}>
              Season {season}&apos;s longest survivors
            </h2>
            <p className="home-section__lead">Living characters by time survived in game, when the records were saved.</p>
            <ol className="home-survivors">
              {archive.longest.map((s, i) => (
                <li key={`${s.name}-${i}`} className="home-survivor">
                  <span className="home-survivor__rank" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="home-survivor__name">{s.name}</span>
                  <span className="home-survivor__hours">{formatHoursSurvived(s.hours)}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}

      <LeaderboardPanel data={archive.leaderboard} unavailable={false} loading={false} />
    </>
  )
}

/** The season links at the top: newest first, the one shown marked. */
function SeasonLinks({ shown }: { shown: number | null }) {
  return (
    <nav aria-label="Seasons">
      <ul className="records-page__seasons">
        <li>
          <Link className="home-section__more-link" to={RECORDS_HREF} aria-current={shown === null ? 'page' : undefined}>
            This season
          </Link>
        </li>
        {[...SEASONS]
          .sort((a, b) => b - a)
          .filter((n) => n === NEXT_SEASON || hasSeasonArchive(n))
          .map((n) => (
            <li key={n}>
              <Link className="home-section__more-link" to={seasonRecordsHref(n)} aria-current={shown === n ? 'page' : undefined}>
                Season {n}
              </Link>
            </li>
          ))}
      </ul>
    </nav>
  )
}

export function RecordsPage({ season }: { season?: number }) {
  const now = useNow()
  const launched = isLaunched(now)
  const playing = currentSeason(now)

  let body: JSX.Element
  if (season === undefined) {
    body = launched ? (
      <>
        <LiveSeasonRecords linkToRecords={false} />
        <Leaderboard />
      </>
    ) : (
      <>
        <NextSeasonRecords now={now} />
        <ArchivedSeason season={PREVIOUS_SEASON} />
      </>
    )
  } else if (hasSeasonArchive(season) && season < NEXT_SEASON) {
    // A closed season always reads its saved copy, even before the next one launches
    // (Season 1 is still "being played" until noon on December 19, but it is closed).
    body = <ArchivedSeason season={season} />
  } else if (season === NEXT_SEASON && !launched) {
    body = <NextSeasonRecords now={now} />
  } else if (season === playing) {
    body = (
      <>
        <LiveSeasonRecords linkToRecords={false} />
        <Leaderboard />
      </>
    )
  } else {
    body = <p className="home-section__note">There are no records for Season {season}.</p>
  }

  const title = season === undefined ? 'Records' : `Season ${season} records`
  const known = season === undefined || season === NEXT_SEASON || hasSeasonArchive(season)
  return (
    <Layout>
      <SEOHead
        title={title}
        description="Dystopian Outcasts season records: first death and kill, most kills, longest lives, most skill levels, biggest faction and the leaderboard, for every season."
        noIndex={!known}
      />
      <main className="records-page">
        <header className="records-page__header">
          <h1 className="records-page__title">{title}</h1>
          <p className="records-page__lead">
            Every season&apos;s records. When a season ends, its records are saved here for good, and a wipe starts a new set.
          </p>
          <SeasonLinks shown={season ?? null} />
        </header>
        {body}
      </main>
    </Layout>
  )
}
