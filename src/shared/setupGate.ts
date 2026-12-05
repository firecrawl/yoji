// When a Mac window opens on first run or Setup (src/renderer/src/FirstRun.tsx, Setup.tsx) instead of the app, and when
// Tasks shows the getting-started checklist. Kept apart from the screens so the main process's relaunch tests
// (src/main/session.test.ts) check the very rules the window uses.
import type { ConfigState } from './bridge';

/**
 * Whether a window shows the first-run flow: on any computer that isn't signed in, and until the flow is finished, even
 * after it saved the URL and signed in partway through. A server kept from an earlier install (Windows and Linux keep
 * userData when yoji is uninstalled) or a sign-in the server ended doesn't skip it: Setup's bare server and code form
 * dead-ended people who had no other device to get a code from. A computer signed in before the flow existed has no
 * `welcome` and never sees it, and one whose Keychain wouldn't give its sign-in back gets Setup's sign-in-again screen.
 */
export function showsFirstRun(cfg: ConfigState | null): boolean {
  if (!cfg) return false;
  return cfg.welcome === 'flow' || (!cfg.account && !cfg.sessionUnreadable);
}

/** Whether Tasks shows the getting-started checklist: only on a Mac that went through the flow, until it's done or dismissed. */
export const showsChecklist = (cfg: ConfigState | null): boolean => cfg?.welcome === 'checklist';

/**
 * Whether a window shows Setup instead of the app. A Mac with a URL and a sign-in it can read goes straight to the app
 * on every launch; only the deployment refusing it, before anything loaded, brings it back here.
 */
export function needsSetup(cfg: ConfigState | null, conn: { ready: boolean; error: string | null }): boolean {
  if (!cfg?.convexUrl) return true;
  if (cfg.sessionUnreadable) return true;
  return !!conn.error && !conn.ready;
}
