// Launch tasks close themselves the day after their launch (convex/launchClose.ts).
import type { SessionFields, TaskFields } from './types';

/** The title older launch tasks were given before they carried the launch flag. */
const LAUNCH_TITLE = /^\s*launch:/i;

/** The task for a launch itself: flagged when it was made, or titled "Launch: ..." if it never was. Prep work such as "X launch: visual" is not one. */
export const isLaunchTask = (t: Pick<TaskFields, 'title' | 'launch'>): boolean => t.launch ?? LAUNCH_TITLE.test(t.title);

/** The launch's date: the day of its calendar block, else the day it's scheduled on, else its deadline. */
export const launchDay = (t: Pick<TaskFields, 'day' | 'due'>, session?: Pick<SessionFields, 'day'>): string | undefined => session?.day ?? t.day ?? t.due;

/**
 * Whether to close a launch task today (YYYY-MM-DD in the owner's zone): it's still open, its launch day has passed,
 * and it wasn't already closed for that day once and reopened.
 */
export function closesToday(t: Pick<TaskFields, 'title' | 'launch' | 'status' | 'day' | 'due' | 'autoClosed'>, session: Pick<SessionFields, 'day'> | undefined, today: string): boolean {
  if (t.status === 'done' || t.status === 'canceled' || !isLaunchTask(t)) return false;
  const day = launchDay(t, session);
  return !!day && day < today && t.autoClosed?.day !== day;
}
