import { Link } from 'react-router-dom';
import { useNow } from '../../hooks/useNow';
import { isLaunched, PREVIOUS_SEASON, RECORDS_HREF, SEASON_2_LAUNCH_ISO, seasonRecordsHref } from '../../lib/season';
import { LocalTime } from '../common/LocalTime';
import '../../styles/components/season.css';

// One line under a home section (the longest survivors band): when the new season's
// records begin, in the viewer's own time, and where the records are (owner, 2026-12-01).

export function SeasonNextLine() {
  const now = useNow();
  const launched = isLaunched(now);
  return (
    <div className="season-next">
      {!launched && (
        <p>
          New records begin <strong><LocalTime at={SEASON_2_LAUNCH_ISO} showEastern /></strong>.
        </p>
      )}
      <p className="season-next__links">
        {!launched && (
          <Link className="home-section__more-link" to={seasonRecordsHref(PREVIOUS_SEASON)}>
            Season {PREVIOUS_SEASON}&apos;s records
          </Link>
        )}
        <Link className="home-section__more-link" to={RECORDS_HREF}>
          {launched ? 'See every record' : 'The records page'}
        </Link>
      </p>
    </div>
  );
}
