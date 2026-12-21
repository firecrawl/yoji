// Optional values a build can add in yoji/extensions/app.ts. Without that file each consumer falls back to a neutral
// default. The Mac app, the phone app and Convex resolve `@extensions/app` to that file when it exists and to
// noExtensions.ts when it doesn't.
import values from '@extensions/app';

export interface Extensions {
  /** The repo a bare #123 or commit SHA in agent text links to (see refs.ts). Without it they stay plain text. */
  homeRepo?: string;
  /**
   * The Captain a yoji Agent hand-off goes to when you name none that yoji lists by that name; it routes the brief to
   * whoever owns the work. Without it, a hand-off goes only to a Captain named in the request.
   */
  handoff?: { router: string };
  /**
   * Routines the Automations page lists first, each with the automation that carries it, found by name. A routine with
   * no automation yet shows as not set up. Without it the page lists only the automations themselves.
   */
  routines?: RoutinePlan[];
}

/** A planned routine: its name, its schedule in words, and a case-blind pattern that finds its automation by name. */
export interface RoutinePlan { name: string; schedule: string; match: string }

export const extensions: Extensions = values;
