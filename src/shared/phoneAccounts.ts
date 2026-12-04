// How the phone keeps its yoji accounts (mobile/src/data/accounts.ts), without the platform: the Keychain item each
// account's sign-in lives in, turning the single connection of earlier builds into the first account, the folder each
// account's files go in, and which preferences belong to an account rather than to the phone. The list itself follows
// ./accounts.

import { NO_ACCOUNTS, parseAccounts, upsertAccount, type Accounts } from './accounts';

/** What an account's Keychain item holds: where it is and its sign-in. */
export interface AccountSecret {
  convexUrl: string;
  refreshToken?: string;
}

export const secretKey = (id: string): string => `yoji.account.${id}`;

/** The expo-secure-store calls an account's Keychain item uses; accounts.ts passes the module itself. */
export interface SecretStore {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: number;
  getItem(key: string, options?: { keychainService?: string; keychainAccessible?: number }): string | null;
  setItem(key: string, value: string, options?: { keychainService?: string; keychainAccessible?: number }): void;
  deleteItemAsync(key: string, options?: { keychainService?: string; keychainAccessible?: number }): Promise<void>;
}

/**
 * Where an account's Keychain item is saved: readable while the phone is locked once it has been unlocked since boot
 * (a prewarmed launch, a notification), and never in a backup or on another phone, so a restored phone signs in again.
 * Earlier builds saved it AFTER_FIRST_UNLOCK under expo-secure-store's default service. It needs a service of its own
 * because expo-secure-store finds an item by key whatever its accessibility, and saving over one keeps its accessibility.
 */
const thisDevice = (store: SecretStore) => ({ keychainService: 'yoji.accounts', keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });

/** Saves an account's Keychain item and deletes the copy an earlier build saved; throws when the Keychain refuses. */
export function saveSecretItem(store: SecretStore, id: string, raw: string): void {
  store.setItem(secretKey(id), raw, thisDevice(store));
  void store.deleteItemAsync(secretKey(id)).catch(() => undefined);
}

/**
 * Reads an account's Keychain item, moving one an earlier build saved to this phone only. A move that fails leaves it
 * where it was until a later read. Throws while the Keychain is locked, which never means signed out.
 */
export function readSecretItem(store: SecretStore, id: string): string | null {
  const raw = store.getItem(secretKey(id), thisDevice(store));
  if (raw !== null) return raw;
  const earlier = store.getItem(secretKey(id));
  if (earlier === null) return null;
  try {
    saveSecretItem(store, id, earlier);
  } catch {
    /* the Keychain refused the write; the item moves at a later read */
  }
  return earlier;
}

/** Deletes an account's Keychain item, wherever a build saved it. */
export function deleteSecretItem(store: SecretStore, id: string): void {
  for (const options of [thisDevice(store), undefined]) void store.deleteItemAsync(secretKey(id), options).catch(() => undefined);
}

export function parseSecret(raw: string | null): AccountSecret | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v.convexUrl !== 'string' || !v.convexUrl) return null;
    return { convexUrl: v.convexUrl, ...(typeof v.refreshToken === 'string' && v.refreshToken ? { refreshToken: v.refreshToken } : {}) };
  } catch {
    return null;
  }
}

/**
 * One-time upgrade: whether a Keychain item still holds the access key earlier builds kept, so it is written back
 * without it (`parseSecret`), or deleted when nothing else in it can be read. An item with only the key and no sign-in
 * leaves its account needing a sign-in.
 */
export function holdsAccessKey(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    return !!v && typeof v === 'object' && 'accessKey' in v;
  } catch {
    return false;
  }
}

/** The account list as yoji-prefs.json keeps it: the list, and which account came from the single connection. */
export interface PhoneAccounts {
  accounts: Accounts;
  /** The account made from yoji.connection.v2, which keeps the files where earlier builds put them. */
  legacy: string | null;
  /** Set once the single connection was looked at, so signing out of every account never brings it back. */
  migrated: boolean;
}

export interface LegacyConnection {
  convexUrl: string;
}

/** Reads yoji.connection.v2 for its deployment only: the access key earlier builds saved with it is left behind. */
export function parseLegacyConnection(raw: string): LegacyConnection | null {
  try {
    const c = JSON.parse(raw) as { convexUrl?: unknown } | null;
    return c && typeof c.convexUrl === 'string' && c.convexUrl ? { convexUrl: c.convexUrl } : null;
  } catch {
    return null;
  }
}

/**
 * Reads the saved list, or makes it from the connection an earlier build saved: that becomes the first account, named
 * from the cached profile, and keeps today's folders. It has no sign-in yet, so it opens on the sign-in screen with its
 * deployment filled in.
 */
export function startAccounts(
  saved: { accounts: unknown; legacy: unknown; migrated: unknown },
  connection: LegacyConnection | null,
  profile: { name?: string; title?: string } | null,
  now: number,
  newId: () => string,
): PhoneAccounts {
  const accounts = parseAccounts(saved.accounts);
  const legacy = typeof saved.legacy === 'string' && accounts.list.some((a) => a.id === saved.legacy) ? saved.legacy : null;
  if (saved.migrated === true || accounts.list.length) return { accounts, legacy, migrated: true };
  if (!connection?.convexUrl) return { accounts: NO_ACCOUNTS, legacy: null, migrated: true };
  const made = upsertAccount(NO_ACCOUNTS, { url: connection.convexUrl, email: null, name: profile?.name ?? '', title: profile?.title ?? '' }, now, newId);
  return { accounts: made.accounts, legacy: made.id, migrated: true };
}

/** The folder under Documents an account's files live in: the documents folder itself for the first account. */
export const accountFolder = (id: string, legacy: string | null): string[] => (id === legacy ? [] : ['accounts', id]);

/** Where a store lives on the phone: a path under Documents or under Caches. */
export interface Place {
  base: 'document' | 'cache';
  path: string[];
}

/** Every store on the phone that holds one account's data. */
export const ACCOUNT_STORES = ['prefs', 'chatDrafts', 'noteDrafts', 'documentDrafts', 'outbox', 'captainViews'] as const;
export type AccountStore = (typeof ACCOUNT_STORES)[number];

/** Where earlier builds kept each store, which the first account keeps. */
const LEGACY_PLACES: Record<AccountStore, Place> = {
  prefs: { base: 'document', path: ['yoji-prefs.json'] },
  chatDrafts: { base: 'document', path: ['chat-drafts'] },
  noteDrafts: { base: 'document', path: ['note-drafts'] },
  documentDrafts: { base: 'document', path: ['document-drafts'] },
  outbox: { base: 'document', path: ['outbox'] },
  captainViews: { base: 'cache', path: ['captain-views'] },
};

/**
 * Where an account keeps a store: the first account (and a phone with no account yet) where earlier builds did, every
 * other account under Documents/accounts/<id>/, so deleting that folder deletes everything it kept.
 */
export const accountPlace = (store: AccountStore, id: string | null, legacy: string | null): Place =>
  id === null || id === legacy ? LEGACY_PLACES[store] : { base: 'document', path: [...accountFolder(id, legacy), ...LEGACY_PLACES[store].path] };

/** What yoji-prefs.json holds for the phone itself: the theme, the account list, and the phone's half of yoji.prefs. */
export const DEVICE_FILE_KEYS = ['theme', 'accounts', 'accounts.legacy', 'accounts.migrated', 'yoji.prefs'] as const;
export type DeviceKey = (typeof DEVICE_FILE_KEYS)[number];
/** What an account's own prefs file holds: its half of yoji.prefs, its cached profile, the Docs home view and the calendar tip it dismissed. */
export const ACCOUNT_FILE_KEYS = ['yoji.prefs', 'yoji.profile', 'yoji.docs-view', 'yoji.calendarChip'] as const;
export type AccountKey = (typeof ACCOUNT_FILE_KEYS)[number];

/** Display and list preferences hold project, tag and status ids, and Clear finished chats is the account's own setting. */
export const ACCOUNT_PREF_KEYS = ['layout', 'group', 'order', 'hidden', 'showEmpty', 'showSubtasks', 'titleLines', 'filters', 'display', 'calView', 'collapsed', 'clearChats', 'language', 'flightSubtasks'] as const;
/** The week start, the time format and the notification pause and switch are this phone's, whichever account is open. */
export const DEVICE_PREF_KEYS = ['weekStart', 'timeFormat', 'pausedUntil', 'pushOff'] as const;

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const pick = (from: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(keys.filter((k) => k in from).map((k) => [k, from[k]]));

/** The `yoji.prefs` to start from: the account's keys from its own file, the phone's from the phone's file. */
export const readPrefs = (device: unknown, account: unknown): Record<string, unknown> => ({ ...pick(record(device), DEVICE_PREF_KEYS), ...pick(record(account), ACCOUNT_PREF_KEYS) });

/**
 * What a file's `yoji.prefs` becomes when `keys` of `state` are saved into it. Other keys stay, so the first
 * account's file, which is also the phone's, keeps both halves.
 */
export const savePrefs = (stored: unknown, state: object, keys: readonly string[]): Record<string, unknown> => ({ ...record(stored), ...pick(state as Record<string, unknown>, keys) });
