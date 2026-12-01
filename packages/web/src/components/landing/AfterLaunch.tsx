import type { ReactNode } from 'react';
import { useNow } from '../../hooks/useNow';
import { isLaunched } from '../../lib/season';

// Shows its children only from Season 2's launch instant (lib/season.ts). Used for the
// home page parts that would otherwise show Season 1, which has closed (owner, 2026-12-01).

export function AfterLaunch({ children }: { children: ReactNode }) {
  const now = useNow();
  return isLaunched(now) ? <>{children}</> : null;
}
