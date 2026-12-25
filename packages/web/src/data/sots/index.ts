/**
 * State of the Server (SOTS): the server's newsletter, read on the site at /sots.
 *
 * Each issue is a set of page images (public/sots/issue-NN/page-NN.webp, rendered from the
 * issue's PDF at 1400 px wide) and the text of each page, taken from the same PDF so the
 * issue can be read as text by screen readers and searched in the page. The PDF itself is
 * not published: the owner wants the issue read on the page, with nothing to download.
 */
import issue01 from './issue-01.json';
import s2Issue01 from './s2-issue-01.json';

export interface SotsPage {
  n: number;
  title: string;
  src: string;
  width: number;
  height: number;
  lines: string[];
}

export interface SotsIssue {
  /** The issue's address: /sots/<slug>. */
  slug: string;
  issue: string;
  title: string;
  short: string;
  season: string;
  covers: string;
  summary: string;
  cover: string;
  pages: SotsPage[];
}

/** Every issue, newest first. Each one is read at /sots/<slug>. */
export const SOTS_ISSUES: SotsIssue[] = [s2Issue01, { slug: 'issue-01', ...issue01 }];

/** The newest issue, shown at /sots and advertised on the home page. */
export const CURRENT_SOTS: SotsIssue = SOTS_ISSUES[0];

/** The issue at /sots/<slug>; the newest one when there is no slug or it names no issue. */
export function sotsIssueBySlug(slug?: string): SotsIssue {
  return SOTS_ISSUES.find((issue) => issue.slug === slug) ?? CURRENT_SOTS;
}

/** One contents entry per section: a "(continued)" page belongs to the section before it. */
export function sotsContents(issue: SotsIssue): SotsPage[] {
  return issue.pages.filter((page) => !page.title.endsWith('(continued)'));
}
