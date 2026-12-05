// What a sign-in screen shows when something fails: words a person can act on, with a next step, never a raw Convex
// error. Convex's own text ("[CONVEX M(account:setDetails)] [Request ID: …] Server Error", "Could not find public
// function …") means nothing to someone setting yoji up, and a deployment from before a function existed is the one
// case they can fix, so it gets its own words. Text yoji wrote itself (a ConvexError's message, or a sentence from
// the main process) passes through as it is.
import { t } from './i18n';

/** Text that's a raw Convex or server error. No first-run page may show it (firstRunErrors.test.ts). */
export const RAW_ERROR = /\[CONVEX|Server Error|\[Request ID|Uncaught \w*Error|ArgumentValidationError|Could not find public function|ConvexError/;

const OFFLINE = /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|Failed to fetch|NetworkError|network error|socket hang up/i;

/** A failure in plain words: an older server, a sign-in the server ended, no connection, else something to try again. */
export function plainError(e: unknown): string {
  const data = e && typeof e === 'object' && 'data' in e ? (e as { data: unknown }).data : undefined;
  const text = typeof data === 'string' ? data : e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  if (/Could not find public function/.test(text)) return t('shell.err.olderServer');
  if (/Sign in to yoji\./.test(text)) return t('shell.err.signedOut');
  const authored = /Uncaught ConvexError: ([^\n]+)/.exec(text)?.[1]?.trim();
  if (authored && !RAW_ERROR.test(authored)) return authored;
  if (OFFLINE.test(text)) return t('shell.err.offline');
  if (!text.trim() || RAW_ERROR.test(text)) return t('shell.err.server');
  return text;
}
