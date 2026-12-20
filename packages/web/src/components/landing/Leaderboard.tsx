import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLeaderboard } from '../../hooks/useLeaderboard';
import type { Leaderboard as LeaderboardData, TabId } from '../../lib/leaderboard';
import { LeaderboardView, tabDomId } from './LeaderboardView';
import '../../styles/components/home-sections.css';
import '../../styles/components/leaderboard.css';

// "Season <n> leaderboard" (T66): aurora.leaderboard() (T65, migration 036) in four tabs.
// Before 036 exists the function is missing and the section shows one quiet line.
// Names are usernames only (owner decision 2026-12-19).

export function Leaderboard() {
  const { data, unavailable, loading } = useLeaderboard();
  return <LeaderboardPanel data={data} unavailable={unavailable} loading={loading} />;
}

/** The tabs over any board: the live one above, or a season's saved one (/s<n>/records). */
export function LeaderboardPanel({
  data,
  unavailable,
  loading,
}: {
  data: LeaderboardData | null;
  unavailable: boolean;
  loading: boolean;
}) {
  const titleId = useId();
  const prefix = useId();
  const [tab, setTab] = useState<TabId>('kills');
  // Which tabs have "Show all N" pressed (T70): each tab folds and unfolds on its own.
  const [expanded, setExpanded] = useState<Partial<Record<TabId, boolean>>>({});
  const focusPending = useRef(false);

  // An arrow key moved the selection: focus follows it (roving tabindex).
  useEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    document.getElementById(tabDomId(prefix, tab))?.focus();
  }, [tab, prefix]);

  const onSelect = useCallback((next: TabId, viaKey: boolean) => {
    focusPending.current = viaKey;
    setTab(next);
  }, []);

  const onToggle = useCallback((t: TabId) => {
    setExpanded((prev) => ({ ...prev, [t]: !prev[t] }));
  }, []);

  return (
    <LeaderboardView
      titleId={titleId}
      prefix={prefix}
      data={data}
      unavailable={unavailable}
      loading={loading}
      tab={tab}
      onSelect={onSelect}
      expanded={expanded}
      onToggle={onToggle}
      now={new Date()}
    />
  );
}
