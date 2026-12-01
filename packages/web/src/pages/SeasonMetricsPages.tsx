/**
 * Outcast Metrics by season (owner, 2026-12-01).
 *
 *   /metrics, /s2/metrics  Season 2. Until its launch: when it starts counting, in the
 *                          viewer's own time, and nothing else (Season 1's are closed).
 *                          From the launch: the live page (MetricsPage), which counts from
 *                          the new world's start.
 *   /s1/metrics            Season 1's metrics, admins only for now ("Let's hide Outcast
 *                          Metrics for Season 1, for now"), read from the saved copy
 *                          (data/seasons/season-1-races.json), never from the database.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Layout } from '../components/layout/Layout'
import { SEOHead } from '../components/seo/SEOHead'
import { AdminOnly } from '../components/common/AdminOnly'
import { LocalTime } from '../components/common/LocalTime'
import { RacesSection } from '../components/metrics/RacesSection'
import { useNow } from '../hooks/useNow'
import { loadSeasonMetricsArchive, type SeasonMetricsArchive } from '../lib/seasonArchive'
import { countdownText, isLaunched, NEXT_SEASON, PREVIOUS_SEASON, RECORDS_HREF, SEASON_2_LAUNCH_ISO, seasonPath } from '../lib/season'
import { Charts, MetricsPage } from './MetricsPage'
import '../styles/components/home-sections.css'
import '../styles/pages/metrics.css'
import '../styles/components/season.css'

export function CurrentMetricsPage() {
  const now = useNow()
  if (isLaunched(now)) return <MetricsPage />
  return (
    <Layout>
      <SEOHead title="Outcast Metrics" description={`Outcast Metrics for Season ${NEXT_SEASON} of Dystopian Outcasts start counting at launch.`} />
      <main className="metrics">
        <header className="metrics__header">
          <p className="metrics__kicker">Dystopian Outcasts</p>
          <h1 className="metrics__title">Outcast Metrics</h1>
          <p className="metrics__lead">
            Season {NEXT_SEASON}&apos;s metrics start counting when it opens: <LocalTime at={SEASON_2_LAUNCH_ISO} showEastern /> ({countdownText(now)}).
            Players online, hours played, new players, the busiest hours and the three races all start fresh then.
          </p>
          <p className="metrics__back">
            <Link to={RECORDS_HREF}>See the records</Link> or <Link to="/">go back to the home page</Link>
          </p>
        </header>
      </main>
    </Layout>
  )
}

type Load = { state: 'loading' } | { state: 'missing' } | { state: 'ready'; archive: SeasonMetricsArchive }

function ArchivedMetrics({ season }: { season: number }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  useEffect(() => {
    let cancelled = false
    void loadSeasonMetricsArchive(season)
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

  const archive = load.state === 'ready' ? load.archive : null
  return (
    <>
      {archive?.capturedAt && (
        <p className="metrics__lead">
          {archive.final ? 'Final copy, saved ' : 'Saved '}
          <LocalTime at={archive.capturedAt} style="datetime" />. The whole season, frozen.
        </p>
      )}
      {load.state === 'missing' && <p className="home-section__note">Season {season}&apos;s saved metrics could not be loaded.</p>}
      <Charts range="season" season={season} summary={archive?.summary ?? null} loading={load.state === 'loading'} failed={load.state === 'missing'}>
        <RacesSection feed={archive?.races ?? null} loading={load.state === 'loading'} season={season} />
      </Charts>
    </>
  )
}

export function SeasonOneMetricsPage() {
  const season = PREVIOUS_SEASON
  return (
    <Layout>
      <SEOHead title={`Season ${season} metrics`} description={`Outcast Metrics for Season ${season}.`} noIndex />
      <main className="metrics">
        <header className="metrics__header">
          <p className="metrics__kicker">Admins only</p>
          <h1 className="metrics__title">Season {season} metrics</h1>
          <p className="metrics__back">
            <Link to="/metrics">Season {NEXT_SEASON} metrics</Link>
          </p>
        </header>
        <AdminOnly returnTo={seasonPath(season, 'metrics')}>
          <ArchivedMetrics season={season} />
        </AdminOnly>
      </main>
    </Layout>
  )
}
