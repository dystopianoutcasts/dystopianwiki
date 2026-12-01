/**
 * Times in the viewer's own zone, the way a Discord timestamp shows them (owner, 2026-12-01).
 * The browser knows the viewer's zone, so nobody has to pick one: a launch at noon Eastern
 * reads "11:00 AM CST" in Chicago and "2:00 AM" the next day in Tokyo.
 *
 * Styles, named after Discord's tags:
 *   full      Saturday, December 19, 2026 at 12:00 PM EST   (<t:...:F>)
 *   datetime  December 19, 2026 at 12:00 PM EST             (<t:...:f>)
 *   date      December 19, 2026                             (<t:...:D>)
 *   time      12:00 PM EST                                  (<t:...:t>)
 *
 * `timeZone` and `locale` are passed only by tests; the browser fills them in otherwise.
 * Pure of React and the DOM (localTime.test.ts).
 */

export type LocalTimeStyle = 'full' | 'datetime' | 'date' | 'time'

const OPTIONS: Record<LocalTimeStyle, Intl.DateTimeFormatOptions> = {
  full: { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' },
  datetime: { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' },
  date: { year: 'numeric', month: 'long', day: 'numeric' },
  time: { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' },
}

/** The instant in the viewer's zone, or '' when `at` is not a date. Falls back to UTC for an unknown zone. */
export function formatLocal(at: Date | string, style: LocalTimeStyle = 'full', timeZone?: string, locale?: string): string {
  const d = typeof at === 'string' ? new Date(at) : at
  if (Number.isNaN(d.getTime())) return ''
  try {
    return new Intl.DateTimeFormat(locale, { ...OPTIONS[style], timeZone }).format(d)
  } catch {
    return new Intl.DateTimeFormat(locale, { ...OPTIONS[style], timeZone: 'UTC' }).format(d)
  }
}

/** The same instant in US Eastern, the zone announcements are made in: for a tooltip beside the local time. */
export function formatEastern(at: Date | string, style: LocalTimeStyle = 'full', locale = 'en-US'): string {
  return formatLocal(at, style, 'America/New_York', locale)
}
