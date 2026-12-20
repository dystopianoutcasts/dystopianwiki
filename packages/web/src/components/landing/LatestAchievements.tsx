import { useEffect, useId, useRef, useState } from 'react';
import { useNow } from '../../hooks/useNow';
import { useLatestAchievements } from '../../hooks/useAchievements';
import { arrivalText, newestArrival, type AchievementItem } from '../../lib/achievements';
import { LatestAchievementsView } from './LatestAchievementsView';
import '../../styles/components/home-sections.css';
import '../../styles/components/achievements-feed.css';

// "Latest achievements": the newest awards players unlocked this season, from
// aurora.achievements_latest() (migration 056), refreshed every 15 seconds while the tab is
// visible. A shoutout list: who, what, how long ago. Names are usernames only (owner
// decision 2026-12-19). All text is rendered as React text.
//
// Accessibility: a semantic ordered list (newest first); only the newest arrival is read out,
// politely, through one small live region (never the whole list); the relative time is a
// <time> element with the exact instant as its title; nothing relies on colour.
//
// Before migration 056 is applied the functions are missing and the section is not drawn.

export function LatestAchievements() {
  const { latest, loading, failed, unavailable } = useLatestAchievements();
  const now = useNow(15_000);
  const [announcement, setAnnouncement] = useState('');
  const previous = useRef<readonly AchievementItem[] | null>(null);
  const titleId = useId();

  // Announce the newest arrival once per refresh that brings one; the first list is never read out.
  const items = latest?.items ?? null;
  useEffect(() => {
    if (items === null) return;
    const arrival = newestArrival(previous.current, items);
    previous.current = items;
    setAnnouncement(arrival === null ? '' : arrivalText(arrival));
  }, [items]);

  if (unavailable) return null;
  return <LatestAchievementsView titleId={titleId} items={items} now={now} loading={loading} failed={failed} announcement={announcement} />;
}
