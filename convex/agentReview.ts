// Reviewing a yoji Agent proposal to edit documents in the page itself. A proposal that only edits documents is
// shown as hunks in each document (src/shared/docReview.ts): what the agent read, what it proposes, and each run of
// change between them. You accept or reject hunks one at a time or all at once; each press is one step, saved
// through the same path an editor's save and Apply take, so every open editor merges it, and ⌘Z takes the step back.
// A hunk whose blocks changed since the agent read them is never applied: it waits for you to reject it.
import { ConvexError, v, type Infer } from 'convex/values';
import { applyHunks, buildHunks, proposedContent, type Hunk } from '../src/shared/docReview';
import type { DocumentEdit } from '../src/shared/agentDocuments';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { asEdit, type ReadBase } from './agentDocuments';
import { agentCard } from './agentSchema';
import { saveDocument } from './documents';
import { userMutation, userQuery, type UndoEntry } from './lib';
import { restoreEntries } from './undo';

type Card = Infer<typeof agentCard>;
type Decision = 'accepted' | 'rejected';

/** One document a proposal edits: the version the agent read and the hunks it proposes there. */
export interface DocReview { doc: string; title: string; base: ReadBase; hunks: Hunk[] }

export const hunkKey = (doc: string, id: number): string => doc + ':' + id;
const fieldsOf = ({ _id, _creationTime, ...fields }: Doc<'documents'>) => fields;

/**
 * The documents a proposal edits, each with its hunks. Null when it isn't one to review in the page: it does more
 * than edit documents, it lacks the version it read, or it changes nothing.
 */
export function reviewOf(card: Pick<Card, 'kind' | 'calls' | 'lines' | 'bases'>): DocReview[] | null {
  if (card.kind !== 'edit' || !card.calls.length || !card.calls.every((c) => c.tool === 'editDocument')) return null;
  const edits = new Map<string, DocumentEdit[]>();
  for (const [i, c] of card.calls.entries()) {
    const doc = card.lines.find((l) => l.key === String(i))?.doc;
    if (!doc || !card.bases?.some((b) => b.id === doc)) return null;
    edits.set(doc, [...(edits.get(doc) ?? []), asEdit(c.args ?? {})]);
  }
  const out: DocReview[] = [];
  for (const [doc, list] of edits) {
    const base = card.bases!.find((b) => b.id === doc)!;
    try {
      out.push({ doc, title: base.title, base, hunks: buildHunks(base.content, proposedContent(base.content, list)) });
    } catch {
      return null;
    }
  }
  return out.some((r) => r.hunks.length) ? out : null;
}

/** What a proposal card keeps about its review: each document and how many hunks it has there. */
export const reviewSummary = (review: DocReview[] | null): Card['review'] => review?.map((r) => ({ doc: r.doc, title: r.title, hunks: r.hunks.length }));

/** Where a review stands, for the model's history: how many hunks were accepted, rejected and still wait. */
export function reviewNote(card: Card): string {
  const total = (card.review ?? []).reduce((n, r) => n + r.hunks, 0), decided = card.decided ?? [];
  const accepted = decided.filter((d) => d.state === 'accepted').length, rejected = decided.length - accepted, waiting = total - decided.length;
  if (card.state === 'undone') return 'edits they accepted, then undid';
  const parts = [accepted ? accepted + ' accepted' : '', rejected ? rejected + ' rejected' : '', waiting && card.state === 'proposed' ? waiting + ' waiting for review in the document' : ''].filter(Boolean);
  return 'proposal of ' + total + ' edit' + (total === 1 ? '' : 's') + ': ' + (parts.join(', ') || 'none decided');
}

/** A card with no hunk left to decide is done: applied when you accepted any, discarded when you rejected them all. */
function settled(card: Card): Card {
  const total = (card.review ?? []).reduce((n, r) => n + r.hunks, 0), decided = card.decided ?? [];
  if (decided.length < total) return { ...card, state: 'proposed', undo: undefined, appliedAt: undefined };
  if (!decided.some((d) => d.state === 'accepted')) return { ...card, state: 'discarded', undo: undefined, appliedAt: undefined };
  return { ...card, state: 'applied', undo: [...(card.reviewSteps ?? [])].reverse().flatMap((s) => s.undo), appliedAt: Date.now() };
}

async function cardAt(ctx: MutationCtx, messageId: string, cardId: string): Promise<{ m: Doc<'agentMessages'>; i: number; card: Card }> {
  const id = ctx.db.normalizeId('agentMessages', messageId), m = id && (await ctx.db.get(id));
  const i = m ? m.cards.findIndex((c) => c.id === cardId) : -1;
  if (!m || i < 0) throw new ConvexError('That change card no longer exists');
  return { m, i, card: m.cards[i]! };
}

export interface Decided { ok: boolean; step: string | null; decided: number; stale: string[] }

/**
 * Accepts or rejects hunks of a proposal as one step: those named in `hunks` of `doc`, or every undecided one (of
 * `doc`, or of every document). Accepting saves each document once with the hunks that still fit it; a stale one stays
 * undecided and is answered in `stale`. `whole` is Apply or Discard on the card: once that settles it, Undo takes the
 * card back whole, so it keeps no version to review again.
 */
export async function decideHunks(ctx: MutationCtx, m: Doc<'agentMessages'>, i: number, state: Decision, doc?: string, hunks?: number[], whole = false): Promise<Decided> {
  const card = m.cards[i]!;
  if (card.state !== 'proposed') throw new ConvexError('That proposal was already handled');
  const review = reviewOf(card);
  if (!review || !card.review) throw new ConvexError('That proposal has nothing to review');
  const done = new Set((card.decided ?? []).map((d) => d.hunk));
  const picked = review.filter((r) => !doc || r.doc === doc).map((r) => ({ r, hunks: r.hunks.filter((h) => !done.has(hunkKey(r.doc, h.id)) && (!hunks || hunks.includes(h.id))) })).filter((p) => p.hunks.length);
  const step = 's' + Date.now().toString(36) + (card.decided?.length ?? 0).toString(36);
  const undo: UndoEntry[] = [], decided: string[] = [], stale: string[] = [];
  for (const { r, hunks: list } of picked) {
    if (state === 'rejected') {
      decided.push(...list.map((h) => hunkKey(r.doc, h.id)));
      continue;
    }
    const id = ctx.db.normalizeId('documents', r.doc), d = id && (await ctx.db.get(id));
    if (!d) {
      stale.push(...list.map((h) => hunkKey(r.doc, h.id)));
      continue;
    }
    const out = applyHunks(r.base.content, d.content, list);
    stale.push(...out.stale.map((n) => hunkKey(r.doc, n)));
    if (!out.applied.length) continue;
    if (out.content !== d.content) {
      await saveDocument(ctx, d, { title: d.title, content: out.content, editedBy: 'agent' });
      undo.push({ table: 'documents', id: d._id, before: fieldsOf(d), after: { title: d.title, content: out.content } });
    }
    decided.push(...out.applied.map((n) => hunkKey(r.doc, n)));
  }
  if (!decided.length) return { ok: !stale.length, step: null, decided: 0, stale };
  let next = settled({
    ...card,
    decided: [...(card.decided ?? []), ...decided.map((hunk) => ({ hunk, state, step }))],
    ...(undo.length ? { reviewSteps: [...(card.reviewSteps ?? []), { id: step, undo }] } : {}),
  });
  if (whole && next.state !== 'proposed') {
    const { bases: _bases, reviewSteps: _steps, ...rest } = next;
    next = rest;
  }
  await ctx.db.patch(m._id, { cards: m.cards.map((c, j) => (j === i ? next : c)) });
  return { ok: true, step, decided: decided.length, stale };
}

const decideArgs = { messageId: v.string(), cardId: v.string(), doc: v.optional(v.string()), hunks: v.optional(v.array(v.number())) };

/** Accept: puts the hunks into the document as it is now, as one undo step. */
export const accept = userMutation({
  args: decideArgs,
  handler: async (ctx, { messageId, cardId, doc, hunks }): Promise<Decided> => {
    const { m, i } = await cardAt(ctx, messageId, cardId);
    return decideHunks(ctx, m, i, 'accepted', doc, hunks);
  },
});

/** Reject: leaves the document as it is and marks the hunks rejected, as one undo step. */
export const reject = userMutation({
  args: decideArgs,
  handler: async (ctx, { messageId, cardId, doc, hunks }): Promise<Decided> => {
    const { m, i } = await cardAt(ctx, messageId, cardId);
    return decideHunks(ctx, m, i, 'rejected', doc, hunks);
  },
});

/** ⌘Z on a step: takes back what it accepted (keeping what you typed since, the merge Undo uses) and puts its hunks back up for review. */
export const undoStep = userMutation({
  args: { messageId: v.string(), cardId: v.string(), step: v.string() },
  handler: async (ctx, { messageId, cardId, step }): Promise<{ ok: boolean }> => {
    const { m, i, card } = await cardAt(ctx, messageId, cardId);
    if (card.state === 'undone' || !card.decided?.some((d) => d.step === step)) return { ok: false };
    const s = card.reviewSteps?.find((x) => x.id === step);
    if (s) await restoreEntries(ctx, s.undo);
    const next = settled({ ...card, decided: card.decided.filter((d) => d.step !== step), reviewSteps: (card.reviewSteps ?? []).filter((x) => x.id !== step) });
    await ctx.db.patch(m._id, { cards: m.cards.map((c, j) => (j === i ? next : c)) });
    return { ok: true };
  },
});

/**
 * The proposals waiting for review in a document, newest first: the version each read, its hunks and where each
 * stands. The editor places them in the page as it is now and shows a hunk whose blocks changed as stale.
 */
export const forDocument = userQuery({
  args: { doc: v.string() },
  handler: async (ctx, { doc }) => {
    const rows = await ctx.db.query('agentReviews').withIndex('by_doc', (q) => q.eq('doc', doc)).order('desc').take(8);
    const out: { messageId: string; cardId: string; chatId: string; createdAt: number; base: string; hunks: (Hunk & { state: 'pending' | Decision })[] }[] = [];
    for (const row of rows) {
      const m = await ctx.db.get(row.messageId), card = m?.cards.find((c) => c.id === row.cardId);
      if (!m || !card || card.state !== 'proposed' || !card.review) continue;
      const r = reviewOf(card)?.find((x) => x.doc === doc);
      if (!r) continue;
      const states = new Map((card.decided ?? []).map((d) => [d.hunk, d.state]));
      out.push({ messageId: m._id, cardId: card.id, chatId: m.chatId, createdAt: m.createdAt, base: r.base.content, hunks: r.hunks.map((h) => ({ ...h, state: states.get(hunkKey(doc, h.id)) ?? 'pending' })) });
    }
    return out;
  },
});
