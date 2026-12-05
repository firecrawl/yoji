// What you write in a card's reply field (a Captain's Waiting on you box, a Capy form, a crew thread's form, a
// decision's Other…), kept per card in the Mac's drafts store: localStorage, never synced to the phone or sent to
// Convex (syncedDraft only takes yoji.draft.* keys). So the text outlives the card being re-rendered, replaced or closed,
// and a relaunch, and goes only when you send it or dismiss the card.
//
// A card you're writing in also stays where it is when its ask goes away underneath it (a newer message brought a ship
// card, Capy moved on): holdCards keeps it on screen, in place, until its draft is sent or dismissed and its field
// lets go of focus. Cards that arrive meanwhile queue after it.
import { useRef } from 'react';
import { drafts } from './drafts';
import { writingIn as writingWith } from './cards/focus';

export { CARD_FIELD, focusedCard } from './cards/focus';

/** One card's draft key: `scope` is the chat (capy:<id>, local:<connection>:<thread>), `card` the card in it. */
export const cardDraftKey = (scope: string, card: string): string => `yoji.card.${scope}:${card}`;

/** Whether you're writing in that card: its field has focus, or its draft has text in it. */
export const writingIn = (key: string): boolean => writingWith(drafts, key);

/**
 * The cards to draw: every live one, plus each card drawn before that has gone from `live` while `busy` (you're
 * writing in it). Cards keep the order they were first drawn in and new ones go after them, so a held card is never
 * moved, remounted or pushed aside by one that arrives.
 */
export function holdCards<T>(kept: ReadonlyMap<string, T>, live: ReadonlyMap<string, T>, busy: (id: string) => boolean): Map<string, T> {
  const out = new Map<string, T>();
  for (const [id, card] of kept) {
    if (live.has(id)) out.set(id, live.get(id)!);
    else if (busy(id)) out.set(id, card);
  }
  for (const [id, card] of live) if (!out.has(id)) out.set(id, card);
  return out;
}

/** holdCards across renders: the cards a pane draws now, and which of them are only held (their ask has gone). */
export function useHeldCards<T>(live: ReadonlyMap<string, T>, busy: (id: string) => boolean): { cards: Map<string, T>; held: (id: string) => boolean } {
  const kept = useRef<Map<string, T>>(new Map());
  const cards = holdCards(kept.current, live, busy);
  kept.current = cards;
  return { cards, held: (id) => cards.has(id) && !live.has(id) };
}
