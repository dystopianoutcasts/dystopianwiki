import type { ComponentType, ReactNode } from 'react';
import { OVERCLOCK_PATH } from '../../lib/links';

// Step 2 of "Join in four steps" (owner, 2026-12-18): after subscribing to the collection,
// get Outcast Overclock. Highly recommended, not required to join (owner, 2026-12-18, correcting
// the same day's "required"). The step says why in a few lines (the Java side
// of our mods, a faster start, game memory) and sends the player to /buddy, which has the
// installer, the steps for each system and the longer answers.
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
        Once you're subscribed to the collection, install Outcast Overclock. You can join without it, but we
        highly recommend it. It takes about a minute, you do it once, and it makes your game better:
      </p>
      <ul className="home-step__list">
        <li>
          <strong>Java, not just Lua.</strong> It lets the game run the Java side of our mods: fixes and
          features that ordinary Lua mods can't reach.
        </li>
        <li>
          <strong>A faster start.</strong> It skips work the game does on every launch that players never
          need.
        </li>
        <li>
          <strong>Game memory (RAM) set for you.</strong> Project Zomboid uses 3 GB unless told otherwise.
          The installer offers a bigger size, and only sizes your PC can spare.
        </li>
      </ul>
      <p className="home-step__detail home-step__links">
        <LinkComponent to={OVERCLOCK_PATH}>Get Outcast Overclock</LinkComponent>
      </p>
      <p className="home-step__detail">Updates come through Steam after that. Uninstall any time with one click.</p>
    </li>
  );
}
