import { Link } from 'react-router-dom';
import { useNow } from '../../hooks/useNow';
import { formatLaunchLocal, SEASON_2_LAUNCH } from '../../lib/season';
import { AnnouncementView, type SiteLink } from './AnnouncementView';
import '../../styles/components/mascot-vote-callout.css';
import '../../styles/components/season.css';

// The home page's announcements band (owner, 2026-12-01), in the place the mascot
// result had. Season 2 opens Saturday, December 19, 2026 at noon Eastern; the time is
// shown in each viewer's own zone, as a Discord timestamp is, with a countdown. At the
// launch instant it turns into "Season 2 is live" by itself (AnnouncementView.tsx).

const routerLink: SiteLink = (to, className, children) => (
  <Link to={to} className={className}>
    {children}
  </Link>
);

export function AnnouncementsSection() {
  const now = useNow();
  return <AnnouncementView now={now} localTime={formatLaunchLocal(SEASON_2_LAUNCH)} siteLink={routerLink} />;
}
