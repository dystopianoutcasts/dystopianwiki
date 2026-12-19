import { Layout } from '../components/layout/Layout';
import { HeroSection } from '../components/landing/HeroSection';
import { ServerNow } from '../components/landing/ServerNow';
import { ActivitySection } from '../components/landing/ActivitySection';
import { ServerSettings } from '../components/landing/ServerSettings';
import { JoinSteps } from '../components/landing/JoinSteps';
import { SurvivorsBoard } from '../components/landing/SurvivorsBoard';
import { SeasonRecords } from '../components/landing/SeasonRecords';
import { Leaderboard } from '../components/landing/Leaderboard';
import { OutcastModsShowcase } from '../components/landing/OutcastModsShowcase';
import { LatestAchievements } from '../components/landing/LatestAchievements';
import { AboutSection } from '../components/landing/AboutSection';
import { AnnouncementsSection } from '../components/landing/AnnouncementsSection';
import { AfterLaunch } from '../components/landing/AfterLaunch';
import { SotsCallout } from '../components/landing/SotsCallout';
import { CommunityBanner } from '../components/landing/CommunityBanner';
import { SupportSection } from '../components/landing/SupportSection';
import { SEOHead } from '../components/seo/SEOHead';
import '../styles/components/boone-details.css';
import '../styles/components/hero-cockpit.css';

// Top to bottom: the server and how to get in, proof it is alive (the map, who is
// on, when people play, who has lasted), how it plays, what we build, who we are.
// Live figures come from aurora.home_summary() (migration 027); anything not
// reported yet reads "TBD".
export function HomePage() {
  return (
    <Layout>
      <SEOHead
        title="Dystopian Outcasts"
        description="Dystopian Outcasts is a Project Zomboid community: a multiplayer server with a live map, our own mods, and free modding guides for Lua scripting, items, recipes and game mechanics."
      />
      <main>
        <HeroSection />
        <AnnouncementsSection />
        <ServerNow />
        <SotsCallout />
        {/* Season 1's activity and metrics are closed (owner, 2026-12-01); Season 2's show from launch. */}
        <AfterLaunch>
          <ActivitySection />
        </AfterLaunch>
        <JoinSteps />
        <ServerSettings />
        <SurvivorsBoard />
        <SeasonRecords />
        {/* Season 1's board stays on /s1/records; the home page shows the season being played. */}
        <AfterLaunch>
          <Leaderboard />
        </AfterLaunch>
        <OutcastModsShowcase />
        {/* Season 2's shoutout list (migration 056): from the launch, with the other live sections. */}
        <AfterLaunch>
          <LatestAchievements />
        </AfterLaunch>
        <AboutSection />
        <CommunityBanner />
        <SupportSection />
      </main>
    </Layout>
  );
}
