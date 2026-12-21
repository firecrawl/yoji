// The secret store a build can add in yoji/extensions/main.ts, where value request cards save what you type. A build
// without that file has none: its cards can only set route tokens (convex/routeTokens.ts). Only the main process
// loads it, so a value handed to it never reaches a window, Convex or a log.
import values from '@extensions/main';

/** A setting the store needs to know where to save, such as which project or folder. None of them is secret. */
export interface ValueStoreField { key: string; label: string; placeholder?: string }

export interface ValueStore {
  /** What the card calls it. */
  name: string;
  /** The settings it asks for, saved on this Mac (secureValues.ts). */
  fields: ValueStoreField[];
  /** Where it saves with these settings, for the card and the reply ("Acme · prod · /agents"); empty while they're incomplete. */
  where(config: Record<string, string>): string;
  /** Whether it holds a sign-in it can use now. */
  signedIn(): Promise<boolean>;
  /** Signs in as you (in the browser, say), with its settings; throws with a message to show when it can't. */
  signIn(config: Record<string, string>): Promise<void>;
  /** Saves the value under `name`, creating or replacing it. Throws with a message to show, which must never contain the value. */
  save(name: string, value: string, config: Record<string, string>): Promise<void>;
}

export interface MainExtensions {
  valueStore?: () => ValueStore;
}

export const mainExtensions: MainExtensions = values;
