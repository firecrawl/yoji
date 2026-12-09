// The catalogs, one per language. English is the source: its keys are the type every other catalog must fill, so a
// missing or extra key fails the typecheck. French, Spanish, German and Japanese are a machine-translated first pass awaiting a
// native speaker's review; ../REVIEW.md tracks each language and the glossary.
import type { Message } from '../types';
import en from './en';
import fr from './fr';
import es from './es';
import de from './de';
import ja from './ja';
import own from '@extensions/i18n';

export type { Message, Plural } from '../types';
/** A build's own messages (extensions/i18n.ts), laid over each language; none without that file. */
type Own = typeof own extends { en: infer O } ? O : Record<never, Message>;
export type Key = keyof typeof en | keyof Own;
export type Catalog = Record<Key, Message>;
/** What a language's catalog files fill: every English key, without a build's own. */
export type SharedCatalog = Record<keyof typeof en, Message>;
/** One area of a catalog, typed by its English file, so a translation can't drop or invent a key. */
export type Area<T> = { [K in keyof T]: Message };

const shared = { en, fr, es, de, ja } satisfies Record<string, SharedCatalog>;
const over = own as Partial<Record<keyof typeof shared, Record<string, Message>>>;

export const catalogs = {
  en: { ...shared.en, ...over.en } as Catalog,
  fr: { ...shared.fr, ...over.fr } as Catalog,
  es: { ...shared.es, ...over.es } as Catalog,
  de: { ...shared.de, ...over.de } as Catalog,
  ja: { ...shared.ja, ...over.ja } as Catalog,
};
