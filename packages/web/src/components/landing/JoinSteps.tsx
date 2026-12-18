import { useId } from 'react';
import { Link } from 'react-router-dom';
import { useHomeSummary } from '../../hooks/useHomeSummary';
import { joiningText } from '../../lib/homeSummary';
import { DISCORD_URL, JOIN_SECTION_ID, SERVER_IP, SERVER_PORT } from '../../lib/links';
import { CopyField } from './CopyField';
import { GetTheModsStep } from './GetTheModsStep';
import { GetOverclockStep, type StepLinkProps } from './GetOverclockStep';
import { SquadronPatch } from './BooneDetails';

// "Join in four steps". Step 1 links the Workshop collection (owner, 2026-10-03;
// GetTheModsStep, ids in lib/links.ts). Step 2 is Outcast Overclock, highly recommended
// but not required to join (owner, 2026-12-18; GetOverclockStep, which links /buddy). The address is the owner's (lib/links.ts); the
// mod count and the joining rules come from the server's own settings (027).
// The section is linkable as /#join (KB05): App's ScrollToHash scrolls to it after the
// page renders and moves focus to the heading, which is why the heading takes tabIndex -1.

/** react-router's Link in the shape GetOverclockStep takes, so /buddy opens without a reload. */
function StepLink({ to, className, children }: StepLinkProps) {
  return (
    <Link to={to} className={className}>
      {children}
    </Link>
  );
}

export function JoinSteps() {
  const { summary } = useHomeSummary();
  const titleId = useId();
  const workshop = Array.isArray(summary?.settings.WorkshopItems)
    ? (summary?.settings.WorkshopItems as unknown[]).length
    : null;

  return (
    <section
      id={JOIN_SECTION_ID}
      className="home-section home-section--alt home-section--anchor home-section--join fade fade--green-left boone-rivets"
      aria-labelledby={titleId}
    >
      <SquadronPatch />
      <div className="home-section__inner">
        <h2 className="home-section__title" id={titleId} tabIndex={-1}>
          Join in four steps
        </h2>
        <ol className="home-steps">
          <GetTheModsStep workshop={workshop} />
          <GetOverclockStep LinkComponent={StepLink} />
          <li className="home-step">
            <span className="home-step__number" aria-hidden="true">3</span>
            <h3 className="home-step__title">Connect</h3>
            <p>Start Project Zomboid, choose Join, then add the server by its address.</p>
            <p className="home-step__detail">Joining: {joiningText(summary)}</p>
            <dl className="home-step__actions home-step__address">
              <div>
                <dt>IP</dt>
                <dd><CopyField value={SERVER_IP} what="IP" /></dd>
              </div>
              <div>
                <dt>Port</dt>
                <dd><CopyField value={String(SERVER_PORT)} what="port" /></dd>
              </div>
            </dl>
          </li>
          <li className="home-step">
            <span className="home-step__number" aria-hidden="true">4</span>
            <h3 className="home-step__title">Say hi on Discord</h3>
            <p>Find people to survive with, ask questions, and hear about events first.</p>
            <div className="home-step__actions">
              <a className="home-step__button" href={DISCORD_URL} target="_blank" rel="noopener noreferrer">
                Join our Discord
              </a>
            </div>
          </li>
        </ol>
      </div>
    </section>
  );
}
