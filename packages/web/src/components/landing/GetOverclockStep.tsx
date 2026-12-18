import type { ComponentType, ReactNode } from 'react';
import { OVERCLOCK_PATH } from '../../lib/links';

// Step 2 of "Join in four steps" (owner, 2026-12-18): after subscribing to the collection,
// get Outcast Overclock. Highly recommended, not required to join (owner, 2026-12-18, correcting
// the same day's "required"). Kept as short as the other steps (owner, 2026-12-18: "keep things
// simple and short"): one sentence naming what it does (the Java side of our mods, a faster start,
// game memory) and a button to /buddy, which has the installer, the steps for each system and the
// longer answers ("What it does for your game").
//
// Hook-free and router-free so node:test can render it: the in-site link component is passed
// in (JoinSteps passes react-router's Link), as OutcastInvitationView does.

export interface StepLinkProps {
  to: string;
  className?: string;
  children?: ReactNode;
}

export function GetOverclockStep({ LinkComponent }: { LinkComponent: ComponentType<StepLinkProps> }) {
  return (
    <li className="home-step">
      <span className="home-step__number" aria-hidden="true">2</span>
      <h3 className="home-step__title">Get Outcast Overclock</h3>
      <p>
        <span className="home-step__badge">Highly recommended</span>
      </p>
      <p>
        A one-minute install. It runs the Java side of our mods, gives you a faster start, and sets game
        memory (RAM) for your PC. You can join without it.
      </p>
      <div className="home-step__actions">
        <LinkComponent to={OVERCLOCK_PATH} className="home-step__button">
          Get Outcast Overclock
        </LinkComponent>
      </div>
    </li>
  );
}
