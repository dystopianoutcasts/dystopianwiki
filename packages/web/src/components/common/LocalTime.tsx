import { formatEastern, formatLocal, type LocalTimeStyle } from '../../lib/localTime';

// A time shown in the viewer's own zone, like a Discord timestamp (lib/localTime.ts).
// The machine-readable instant is in dateTime; hovering shows the same moment in Eastern,
// the zone announcements are made in. With `showEastern`, a viewer outside Eastern also
// sees the Eastern time as text, "(12:00 PM EST)", for touch, keyboard and screen-reader
// users, and anyone who wants to check the conversion. No hooks, so it renders in a test.

export function LocalTime({ at, style = 'full', showEastern = false }: { at: string; style?: LocalTimeStyle; showEastern?: boolean }) {
  const text = formatLocal(at, style);
  if (text === '') return null;
  const easternTime = formatEastern(at, 'time');
  const sameZone = formatLocal(at, 'time') === easternTime;
  return (
    <>
      <time dateTime={at} title={`${formatEastern(at, style === 'time' ? 'datetime' : style)} (Eastern)`}>
        {text}
      </time>
      {showEastern && !sameZone && <span className="local-time__eastern"> ({easternTime})</span>}
    </>
  );
}
