// Which card reply field you're in, read from the page, so a card can stay put while you write in it (cardDrafts.ts).
import type { Drafts } from '../../../shared/drafts';

/** The attribute a card's reply field carries with its draft key, so a pane can tell which card holds focus. */
export const CARD_FIELD = 'data-card-draft';

/** The draft key of the card reply field that has focus; null when focus is anywhere else. */
export function focusedCard(): string | null {
  const el = typeof document === 'undefined' ? null : document.activeElement;
  return el?.getAttribute(CARD_FIELD) ?? null;
}

/** Whether you're writing in that card: its field has focus, or its draft in `drafts` has text in it. */
export const writingIn = (drafts: Drafts, key: string): boolean => focusedCard() === key || !!drafts.get(key).text.trim();
