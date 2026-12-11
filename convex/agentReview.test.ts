// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

const replies: string[] = [];
vi.mock('./ai', async (orig) => ({
  ...(await orig<typeof import('./ai')>()),
  generate: vi.fn(async () => ({ text: replies.shift() ?? '{"reply": "Done."}', claude: true, finish: 'stop', cost: 0 })),
}));

const modules = import.meta.glob('./**/*.ts');
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const head = (text: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
const doc = (...blocks: object[]) => JSON.stringify({ type: 'doc', content: blocks });
const texts = (content: string) => (JSON.parse(content).content as { content?: { text?: string }[] }[]).map((b) => (b.content ?? []).map((k) => k.text ?? '').join(''));
const LAUNCH = doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Timeline'), para('Teaser Friday, film Monday.'), head('Owners'), para('Odette writes, Bram cuts.'));
const PROPOSE = JSON.stringify({
  calls: [
    { tool: 'editDocument', args: { doc: 'Launch plan', action: 'replaceBlocks', block: 1, markdown: 'Ship the teaser on Thursday.' } },
    { tool: 'editDocument', args: { doc: 'Launch plan', action: 'insertAfter', heading: 'Timeline', markdown: '## Risks\n\nRain on Monday.' } },
    { tool: 'editDocument', args: { doc: 'Launch plan', action: 'replaceSection', heading: 'Owners', markdown: 'Odette writes, Bram cuts, Ines books the room.' } },
  ],
  propose: true,
});

afterEach(() => {
  replies.length = 0;
  vi.useRealTimers();
});

async function proposal() {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  const launch = await t.mutation(api.documents.create, { title: 'Launch plan', content: LAUNCH });
  replies.push(JSON.stringify({ calls: [{ tool: 'getDocument', args: { doc: 'Launch plan' } }] }), PROPOSE, '{"reply": "Three edits are in the page for you to review."}');
  const sent = await t.mutation(api.agent.send, { text: 'tighten my launch plan', today: '2026-12-08', timezone: 'America/New_York' });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const card = async () => (await t.query(api.agent.messages, { chatId: sent.chatId })).find((m) => m._id === sent.messageId)!.cards[0]!;
  const ids = { messageId: sent.messageId, cardId: (await card()).id };
  const get = async () => (await t.query(api.documents.get, { id: launch }))!;
  const review = async () => (await t.query(api.agentReview.forDocument, { doc: launch }))[0];
  return { t, launch, ids, card, get, review };
}

describe('reviewing a proposal in the document', () => {
  it('shows a proposal that only edits a document as hunks to review there, and the chat card counts them', async () => {
    const { card, get, review, launch } = await proposal();
    expect(await card()).toMatchObject({ kind: 'edit', state: 'proposed', review: [{ doc: launch, title: 'Launch plan', hunks: 3 }] });
    expect(await card()).not.toHaveProperty('reviewSteps');
    expect((await get()).revision).toBe(0);
    const r = (await review())!;
    expect(r.base).toBe(LAUNCH);
    expect(r.hunks.map((h) => [h.id, h.from, h.to, h.state])).toEqual([[0, 1, 2, 'pending'], [1, 4, 4, 'pending'], [2, 5, 6, 'pending']]);
  });

  it('accepts one hunk as a save of its own, and ⌘Z on that step takes it back and puts it up for review again', async () => {
    const { t, ids, card, get, review } = await proposal();
    const done = await t.mutation(api.agentReview.accept, { ...ids, hunks: [1] });
    expect(done).toMatchObject({ ok: true, decided: 1, stale: [] });
    expect(texts((await get()).content)).toEqual(['Launch plan', 'Ship the teaser on Friday.', 'Timeline', 'Teaser Friday, film Monday.', 'Risks', 'Rain on Monday.', 'Owners', 'Odette writes, Bram cuts.']);
    expect((await get()).editedBy).toBe('agent');
    expect((await review())!.hunks.map((h) => h.state)).toEqual(['pending', 'accepted', 'pending']);
    expect((await card()).state).toBe('proposed');
    expect(await t.mutation(api.agentReview.undoStep, { ...ids, step: done.step! })).toEqual({ ok: true });
    expect((await get()).content).toBe(LAUNCH);
    expect((await review())!.hunks.map((h) => h.state)).toEqual(['pending', 'pending', 'pending']);
  });

  it('rejects a hunk without touching the document, and accepting the rest applies the card, which Undo takes back whole', async () => {
    const { t, ids, card, get, review } = await proposal();
    await t.mutation(api.agentReview.reject, { ...ids, hunks: [0] });
    expect((await get()).revision).toBe(0);
    await t.mutation(api.agentReview.accept, { ...ids });
    expect(texts((await get()).content)).toEqual(['Launch plan', 'Ship the teaser on Friday.', 'Timeline', 'Teaser Friday, film Monday.', 'Risks', 'Rain on Monday.', 'Owners', 'Odette writes, Bram cuts, Ines books the room.']);
    expect(await card()).toMatchObject({ state: 'applied', undoable: true });
    expect(await review()).toBeUndefined();
    expect(await t.mutation(api.agent.undoCard, ids)).toEqual({ ok: true });
    expect((await get()).content).toBe(LAUNCH);
  });

  it('accepts all in one step, and ⌘Z on it reopens the whole review', async () => {
    const { t, ids, card, get, review } = await proposal();
    const all = await t.mutation(api.agentReview.accept, { ...ids });
    expect(all).toMatchObject({ ok: true, decided: 3 });
    expect((await get()).revision).toBe(1);
    expect((await card()).state).toBe('applied');
    await t.mutation(api.agentReview.undoStep, { ...ids, step: all.step! });
    expect((await get()).content).toBe(LAUNCH);
    expect((await card()).state).toBe('proposed');
    expect((await review())!.hunks.every((h) => h.state === 'pending')).toBe(true);
  });

  it('rejects all and the card is discarded with the document untouched', async () => {
    const { t, ids, card, get } = await proposal();
    await t.mutation(api.agentReview.reject, { ...ids });
    expect((await card()).state).toBe('discarded');
    expect((await get()).revision).toBe(0);
  });

  it('never applies a stale hunk: one whose blocks you changed waits for you, and the rest apply with your edit kept', async () => {
    const { t, ids, card, get, launch } = await proposal();
    const typed = doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Timeline'), para('Teaser Friday, film Monday.'), head('Owners'), para('Odette writes, Bram cuts, Wren grades.'));
    await t.mutation(api.documents.update, { id: launch, title: 'Launch plan', content: typed, revision: 0 });
    const out = await t.mutation(api.agentReview.accept, { ...ids });
    expect(out).toMatchObject({ ok: true, decided: 2, stale: [launch + ':2'] });
    expect(texts((await get()).content)).toEqual(['Launch plan', 'Ship the teaser on Thursday.', 'Timeline', 'Teaser Friday, film Monday.', 'Risks', 'Rain on Monday.', 'Owners', 'Odette writes, Bram cuts, Wren grades.']);
    expect((await card()).state).toBe('proposed');
    expect(await t.mutation(api.agentReview.accept, { ...ids, hunks: [2] })).toMatchObject({ ok: false, decided: 0, stale: [launch + ':2'] });
    await t.mutation(api.agentReview.reject, { ...ids, hunks: [2] });
    expect((await card()).state).toBe('applied');
  });

  it("Apply on the card accepts every hunk, as older apps do, and the next turn reads where the review stands", async () => {
    const { t, ids, card, get } = await proposal();
    await t.mutation(api.agentReview.reject, { ...ids, hunks: [2] });
    expect(await t.mutation(api.agent.applyCard, { ...ids, skip: [] })).toEqual({ ok: true });
    expect(texts((await get()).content)).toContain('Ship the teaser on Thursday.');
    expect(texts((await get()).content)).toContain('Odette writes, Bram cuts.');
    expect((await card()).state).toBe('applied');
    const stored = await t.run((ctx) => ctx.db.get(ids.messageId as Id<'agentMessages'>));
    expect(stored!.cards[0]).not.toHaveProperty('bases');
    const { generate } = await import('./ai');
    replies.push('{"reply": "Noted."}');
    await t.mutation(api.agent.send, { text: 'thanks', today: '2026-12-08', timezone: 'America/New_York', chatId: stored!.chatId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const seen = JSON.stringify((generate as unknown as { mock: { calls: unknown[][] } }).mock.calls.at(-1));
    expect(seen).toContain('proposal of 3 edits: 2 accepted, 1 rejected');
  });
});
