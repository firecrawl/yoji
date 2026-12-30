/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import * as capyModule from './capy';
import schema from './schema';
import { answersInYoji } from '../src/shared/captains';
import { cardSendKey, settleCards } from '../src/shared/cards';
import { sealedBefore } from './sealed.fixture';

const modules = import.meta.glob('./**/*.ts');

/** A deployment with Capy connected in Settings → Agents, under the key the fake Capy here expects. */
async function capyTest() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 }));
  return t;
}
const at = (m: number) => `2026-11-06T15:${String(m).padStart(2, '0')}:00Z`;

type Ask = { key: string; kind: string; text: string | null; causeKey: null } | null;

/** Capy's API for one Captain (cap1) with the given transcript, ask and crew; returns every request yoji made. */
function capy({ items, ask = null, crew = [] }: { items: object[]; ask?: Ask; crew?: object[] }) {
  const calls: { path: string; method: string; body?: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const p = url.pathname.replace('/api/v1', '');
    calls.push({ path: p, method: init?.method ?? 'GET', ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
    const body = p === '/captains/cap1' ? { id: 'cap1', name: 'Halcyon', authorId: 'u', status: 'idle', archived: false, member: true, needsYou: !!ask, ask, crewNeedsYou: crew.length, crewCount: crew.length, hasUnreads: false, lastActivityAt: at(9) }
      : p.endsWith('/digest') ? { markdown: '' }
      : p.endsWith('/crew') ? { items: crew }
      : p.endsWith('/messages') ? { items }
      : /^\/threads\/[^/]+\/message$/.test(p) ? { id: '01M6ZZZZZZZZZZZZZZZZZZZZZZ' }
      : null;
    return new Response(body ? JSON.stringify(body) : '', { status: body ? 200 : 404 });
  }));
  return calls;
}

const crewThread = (id: string, title: string, ask: Ask) => ({ id, title, status: 'idle', archived: false, needsYou: true, mentionCount: 1, ask });

const clarify = [
  { id: 'm1', source: 'assistant', text: 'Two quick questions.', createdAt: at(0) },
  { id: 'toolu_c', source: 'tool', tool: 'clarify_questions', text: '', createdAt: at(1) },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Capy forms in a Captain chat', () => {
  it('shows an unanswered clarify card as an open questions form where it was asked', async () => {
    const t = await capyTest();
    capy({ items: clarify, ask: { key: 'conversation', kind: 'conversation', text: 'Answer 2 questions', causeKey: null } });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages.at(-1)).toEqual({ id: 'toolu_c', mine: false, text: '', at: Date.parse(at(1)), senderId: 'cap1', form: { kind: 'questions', text: 'Answer 2 questions' } });
    expect(view.ask).toBeNull();
  });

  it('drops a form once you wrote after it, or once Capy stopped asking, as Capy does', async () => {
    const t = await capyTest();
    capy({ items: [...clarify, { id: 'm2', source: 'user', text: 'Green, and Apple and Plum', sender: null, createdAt: at(2) }], ask: { key: 'conversation', kind: 'conversation', text: 'Answer 2 questions', causeKey: null } });
    expect((await t.action(api.capy.view, { id: 'cap1' })).messages.some((m) => m.form)).toBe(false);
    capy({ items: clarify });
    expect((await t.action(api.capy.view, { id: 'cap1' })).messages.some((m) => m.form)).toBe(false);
    capy({ items: [...clarify, { id: 'toolu_e', source: 'tool', tool: 'environment_request_variables', text: '', createdAt: at(3) }], ask: { key: 'env', kind: 'environment', text: 'Add FIR5726_SCRATCH_TOKEN', causeKey: null } });
    const forms = (await t.action(api.capy.view, { id: 'cap1' })).messages.flatMap((m) => (m.form ? [m.form] : []));
    expect(forms).toEqual([{ kind: 'environment', text: 'Add FIR5726_SCRATCH_TOKEN' }]);
  });

  it('shows no card for a plain final message, or for a needs-you with an empty or whitespace ask', async () => {
    const t = await capyTest();
    const final = [{ id: 'm1', source: 'assistant', text: 'Release notes are done.', createdAt: at(0) }];
    capy({ items: final });
    let view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toBeNull();
    expect(view.messages.some((m) => m.form)).toBe(false);
    for (const text of ['', '   ', null]) {
      capy({ items: final, ask: { key: 'conversation', kind: 'conversation', text, causeKey: null }, crew: [crewThread('jam_x', 'Scratch: empty', { key: 'conversation', kind: 'conversation', text, causeKey: null })] });
      view = await t.action(api.capy.view, { id: 'cap1' });
      expect(view.ask).toBeNull();
      expect(view.crew).toEqual([{ id: 'jam_x', title: 'Scratch: empty' }]);
    }
  });

  it('puts a needs-you ask with no form row under the chat as a reply form', async () => {
    const t = await capyTest();
    capy({ items: [{ id: 'm1', source: 'assistant', text: 'PR is up.', createdAt: at(0) }], ask: { key: 'conversation', kind: 'conversation', text: 'Merge site#250', causeKey: null } });
    expect((await t.action(api.capy.view, { id: 'cap1' })).ask).toEqual({ kind: 'reply', text: 'Merge site#250' });
  });

  it('gives each crew thread waiting on you its form, and answers one with a message to that thread', async () => {
    const t = await capyTest();
    const calls = capy({ items: [], crew: [
      crewThread('jam_q', 'Scratch: questions', { key: 'conversation', kind: 'conversation', text: 'Answer 2 questions', causeKey: null }),
      crewThread('jam_e', 'Scratch: keys', { key: 'environment', kind: 'environment', text: 'Add FIR5726_SCRATCH_TOKEN', causeKey: null }),
      crewThread('jam_d', 'Scratch: desktop', { key: 'desktop', kind: 'desktop', text: 'Sign in on the desktop', causeKey: null }),
    ] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.crew).toEqual([
      { id: 'jam_q', title: 'Scratch: questions', form: { kind: 'questions', text: 'Answer 2 questions' } },
      { id: 'jam_e', title: 'Scratch: keys', form: { kind: 'environment', text: 'Add FIR5726_SCRATCH_TOKEN' } },
      { id: 'jam_d', title: 'Scratch: desktop', form: { kind: 'desktop', text: 'Sign in on the desktop' } },
    ]);
    expect(view.crew.map((c) => answersInYoji(c.form!))).toEqual([true, false, false]);
    await t.action(api.capy.send, { id: 'jam_q', text: 'Green; Apple and Plum', clientKey: 'k1' });
    const sent = calls.find((c) => c.method === 'POST');
    expect(sent?.path).toBe('/threads/jam_q/message');
    expect(JSON.parse(sent!.body!)).toMatchObject({ text: 'Green; Apple and Plum', clientKey: 'k1' });
  });

  it('draws a ship card for each marker in the needs-you message instead of the reply card, and folds the one you answered', async () => {
    const t = await capyTest();
    const mk = (n: number) => `<!-- yoji:ship {"repo":"lumen/site","number":${n},"title":"PR ${n}","sha":"abc1234","summary":"One sentence."} -->`;
    const ask = { key: 'conversation', kind: 'conversation', text: 'Ship or hold #244 and #245', causeKey: null };
    const items = [{ id: 'm1', source: 'assistant', text: `Two PRs are ready.\n${mk(244)}\n${mk(245)}`, createdAt: at(0) }];
    capy({ items, ask });
    let view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.text).toBe('Two PRs are ready.');
    expect(view.messages[0]!.ships?.map((s) => [s.number, s.state, s.sha])).toEqual([[244, 'open', 'abc1234'], [245, 'open', 'abc1234']]);
    expect(view.ask).toBeNull();
    capy({ items: [...items, { id: 'm2', source: 'user', text: 'ship it on lumen/site#244', sender: null, createdAt: at(1) }] });
    view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.ships?.map((s) => s.state)).toEqual(['approved', 'open']);
  });

  it('draws a decision card for each ask marker instead of the reply card, and folds the option you chose', async () => {
    const t = await capyTest();
    const ask = { key: 'conversation', kind: 'conversation', text: 'Start the render?', causeKey: null };
    const items = [{ id: 'm1', source: 'assistant', text: 'Ready when you are.\n<!-- yoji:ask {"id":"render","title":"Start the Orbit render"} -->\n<!-- yoji:ship {"repo":"lumen/site","number":244,"title":"PR 244"} -->', createdAt: at(0) }];
    capy({ items, ask });
    let view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.text).toBe('Ready when you are.');
    expect(view.messages[0]!.asks?.map((a) => [a.key, a.state, a.options.map((o) => o.reply)])).toEqual([['render', 'open', ['go on render', 'no on render']]]);
    expect(view.messages[0]!.ships?.map((s) => s.state)).toEqual(['open']);
    expect(view.ask).toBeNull();
    capy({ items: [...items, { id: 'm2', source: 'user', text: 'go on render', sender: null, createdAt: at(1) }] });
    view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.asks?.map((a) => [a.state, a.chosen])).toEqual([['chosen', 'Approve']]);
    expect(view.messages[0]!.ships?.map((s) => s.state)).toEqual(['open']);
  });

  it('draws a card-only message, and shows no reply form once every decision is answered while Capy still says it needs you', async () => {
    const t = await capyTest();
    const ask = { key: 'conversation', kind: 'conversation', text: 'Anything else?', causeKey: null };
    const items = [{ id: 'm1', source: 'assistant', text: '<!-- yoji:ask {"id":"go"} -->', createdAt: at(0) }, { id: 'm2', source: 'user', text: 'no on go', sender: null, createdAt: at(1) }];
    capy({ items, ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]).toMatchObject({ text: '', asks: [{ state: 'chosen', chosen: 'Deny' }] });
    expect(view.ask).toBeNull();
  });

  it('shows no reply form for a needs-you message whose ship cards are all answered, and shows it again for a newer needs-you with no cards', async () => {
    const t = await capyTest();
    const mk = (n: number) => `<!-- yoji:ship {"repo":"lumen/site","number":${n},"title":"PR ${n}","sha":"abc1234","summary":"One sentence."} -->`;
    const ask = { key: 'conversation', kind: 'conversation', text: 'Ship or deny #301, #302 and #303', causeKey: null };
    const items = [
      { id: 'm1', source: 'assistant', text: `Three PRs are ready.\n${mk(301)}\n${mk(302)}\n${mk(303)}`, createdAt: at(0) },
      { id: 'm2', source: 'user', text: 'ship it on lumen/site#301', sender: null, createdAt: at(1) },
      { id: 'm3', source: 'user', text: 'no on lumen/site#302', sender: null, createdAt: at(2) },
      { id: 'm4', source: 'user', text: 'ship it on lumen/site#303', sender: null, createdAt: at(3) },
    ];
    capy({ items, ask });
    let view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.ships?.map((s) => s.state)).toEqual(['approved', 'denied', 'approved']);
    expect(view.ask).toBeNull();
    const later = { key: 'conversation', kind: 'conversation', text: 'Rename the repo?', causeKey: null };
    capy({ items: [...items, { id: 'm5', source: 'assistant', text: 'Shipped two. Shall I rename the repo?', createdAt: at(4) }], ask: later });
    view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toEqual({ kind: 'reply', text: 'Rename the repo?' });
  });

  it('draws the ship card for a marker that names the PR with "pr", instead of the reply card', async () => {
    const t = await capyTest();
    const ask = { key: 'conversation', kind: 'conversation', text: 'Ship or hold engine#2403?', causeKey: null };
    const text = 'The blinking edge stars on Grid Star Countdown are fixed in [engine#2403](https://github.com/lumen/engine/pull/2403). No one has watched it at full speed yet, and CI is still finishing.\n<!-- yoji:ship {"repo":"lumen/engine","pr":2403} -->';
    capy({ items: [{ id: 'm1', source: 'assistant', text, createdAt: at(0) }], ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.ships).toEqual([{ repo: 'lumen/engine', number: 2403, title: 'lumen/engine#2403', summary: '', state: 'open' }]);
    expect(view.messages[0]!.text).not.toContain('yoji:ship');
    expect(view.ask).toBeNull();
  });

  it('logs a marker it can\'t read when the reply card shows in its place', async () => {
    const t = await capyTest();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ask = { key: 'conversation', kind: 'conversation', text: 'Ship or hold #2403?', causeKey: null };
    capy({ items: [{ id: 'm1', source: 'assistant', text: 'Ready.\n<!-- yoji:ship {"repo":"lumen/engine","pull_request":2403} -->', createdAt: at(0) }], ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toEqual({ kind: 'reply', text: 'Ship or hold #2403?' });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Halcyon needs you, but its message m1 has a marker yoji can't read.*no "number", "pr" or "url"$/));
    warn.mockRestore();
  });

  it('draws a Go/Hold card at the end of a long needs-you message and keeps it open past your typed questions and the Captain\'s plain answer', async () => {
    const t = await capyTest();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const ask = { key: 'conversation', kind: 'conversation', text: 'Approve the environments', causeKey: null };
    const marker = '<!-- yoji:ask {"id":"orb4-envs","title":"Create the staging and preview environments for #244","options":[{"label":"Go"},{"label":"Hold"}]} -->';
    capy({ ask, items: [
      { id: 'm1', source: 'assistant', text: `#244 needs your go, plus four steps of yours.\n\n1. **App key.** Generate a private key.\n\n${marker}`, createdAt: at(0) },
      { id: 'm2', source: 'user', text: "I'm stuck at step one. I don't see what you're talking about", clientKey: 'k1', createdAt: at(1) },
      { id: 'm3', source: 'user', text: 'And plainly, what are all these steps for again? Honestly, I forgot.', clientKey: 'k2', createdAt: at(2) },
      { id: 'm4', source: 'assistant', text: 'The App lives in the org settings instead.', createdAt: at(3) },
    ] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    const settled = settleCards(view.messages, 'Halcyon');
    expect(settled[0]!.asks).toEqual([expect.objectContaining({ key: 'orb4-envs', state: 'open', options: [{ label: 'Go', reply: 'Go on orb4-envs' }, { label: 'Hold', reply: 'Hold on orb4-envs' }] })]);
    expect(settled[0]!.text).not.toContain('yoji:ask');
    expect(view.ask).toEqual({ kind: 'reply', text: 'Approve the environments' });
    expect(info).toHaveBeenCalledWith('yoji: Halcyon (cap1) needs you, and its newest message m4 carries no card, so the reply box shows under it; 1 open card above.');
    info.mockRestore();
  });

  it('logs nothing about a missing card when the newest needs-you message carries one', async () => {
    const t = await capyTest();
    const logs = (['log', 'info', 'warn'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const ask = { key: 'conversation', kind: 'conversation', text: 'Go or hold?', causeKey: null };
    capy({ ask, items: [{ id: 'm1', source: 'assistant', text: 'Ready.\n<!-- yoji:ask {"id":"envs","title":"Create the environments","options":[{"label":"Go"},{"label":"Hold"}]} -->', createdAt: at(0) }] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.asks?.map((a) => a.state)).toEqual(['open']);
    expect(view.ask).toBeNull();
    expect(logs.flatMap((l) => l.mock.calls)).toEqual([]);
    logs.forEach((l) => l.mockRestore());
  });

  it('keeps the other three of four ship cards open after you approve one, and after the Captain answers it', async () => {
    const t = await capyTest();
    const mk = (n: number) => `<!-- yoji:ship {"repo":"lumen/site","number":${n},"title":"PR ${n}"} -->`;
    const items = [
      { id: 'm1', source: 'assistant', text: `Four PRs are green.\n${[401, 402, 403, 404].map(mk).join('\n')}`, createdAt: at(0) },
      { id: 'm2', source: 'user', text: 'ship it on lumen/site#402', sender: null, createdAt: at(1) },
      { id: 'm3', source: 'assistant', text: 'Merged #402.', createdAt: at(2) },
    ];
    capy({ items });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.ships?.map((s) => [s.number, s.state])).toEqual([[401, 'open'], [402, 'approved'], [403, 'open'], [404, 'open']]);
  });

  it('shows every card when one message carries four ship markers across two repos, after the Captain moves on and stops needing you', async () => {
    const t = await capyTest();
    const mk = (repo: string, n: number) => `<!-- yoji:ship {"repo":"${repo}","number":${n},"title":"PR ${n}","sha":"1fafcf5b8a032ea082a2045fd72a1f004ae0c17e","summary":"One sentence."} -->`;
    const file = (fileId: string, name: string) => ({ file: { fileId, name, mediaType: 'video/mp4', sizeBytes: 1 } });
    const markers = [mk('lumen/site', 402), mk('lumen/engine', 17805), mk('lumen/engine', 17820), mk('lumen/engine', 17811)].join('\n');
    const items = [
      { id: 'm1', source: 'assistant', text: `There are four ship cards.\n\n- One test fix.\n- Three new primitives.\n\n${markers}`, createdAt: at(0), attachments: [file('f1', 'loop.mp4'), file('f2', 'still.png')] },
      { id: 'm2', source: 'user', text: 'Here is every open fix.', sender: { id: 'jam_peer', relation: 'peer' }, createdAt: at(1) },
      { id: 'm3', source: 'assistant', text: 'Everything you asked for is accounted for. The card is above.', createdAt: at(2) },
      { id: 'm4', source: 'user', text: 'All four leftovers have owners.', sender: { id: 'jam_peer', relation: 'peer' }, createdAt: at(3) },
    ];
    capy({ items });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    const cards = (m: (typeof view.messages)[number]) => m.ships?.map((s) => [`${s.repo}#${s.number}`, s.state]);
    const four = [['lumen/site#402', 'open'], ['lumen/engine#17805', 'open'], ['lumen/engine#17820', 'open'], ['lumen/engine#17811', 'open']];
    expect(cards(view.messages[0]!)).toEqual(four);
    expect(cards(settleCards(view.messages)[0]!)).toEqual(four);
    expect(view.messages.slice(1).every((m) => !m.ships?.length)).toBe(true);
  });

  it('keeps the cards you dismiss from the tray, once each, for that Captain only', async () => {
    const t = await capyTest();
    capy({ items: [{ id: 'm1', source: 'assistant', text: 'One PR.\n<!-- yoji:ship {"repo":"lumen/site","number":7,"title":"PR 7"} -->', createdAt: at(0) }] });
    await t.mutation(api.capy.dismissCard, { id: 'cap1', card: 'm1:ship:lumen/site#7' });
    await t.mutation(api.capy.dismissCard, { id: 'cap1', card: 'm1:ship:lumen/site#7' });
    await t.mutation(api.capy.dismissCard, { id: 'cap2', card: 'm9:ask:other' });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.dismissed).toEqual(['m1:ship:lumen/site#7']);
    expect(view.messages[0]!.ships?.map((s) => s.state)).toEqual(['open']);
  });

  it('keeps a card open after an unrelated message and once Capy stops saying the Captain needs you, and a newer ask gets the reply card', async () => {
    const t = await capyTest();
    const items = [
      { id: 'm1', source: 'assistant', text: 'Which layout?\n<!-- yoji:ask {"id":"p6","title":"First-run layout","options":[{"label":"A","reply":"p6: A"},{"label":"B","reply":"p6: B"}]} -->\n<!-- yoji:ship {"repo":"lumen/site","number":244,"title":"PR 244"} -->', createdAt: at(0) },
      { id: 'm2', source: 'user', text: 'What does B look like on a small window?', sender: null, createdAt: at(1) },
      { id: 'm3', source: 'assistant', text: 'About the same. Also: shall I rename the repo?', createdAt: at(2) },
    ];
    capy({ items });
    let view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.asks?.map((a) => a.state)).toEqual(['open']);
    expect(view.messages[0]!.ships?.map((s) => s.state)).toEqual(['open']);
    const ask = { key: 'conversation', kind: 'conversation', text: 'Rename the repo?', causeKey: null };
    capy({ items, ask });
    view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toEqual({ kind: 'reply', text: 'Rename the repo?' });
    capy({ items: [...items, { id: 'm4', source: 'user', text: 'p6: B', sender: null, createdAt: at(3) }] });
    view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.asks?.map((a) => [a.state, a.chosen])).toEqual([['chosen', 'B']]);
    expect(view.messages[0]!.ships?.map((s) => s.state)).toEqual(['open']);
  });

  it('carries a yoji:close marker on the agent message without showing it, so the card it names closes and the others stay open', async () => {
    const t = await capyTest();
    const items = [
      { id: 'm1', source: 'assistant', text: 'Two picks.\n<!-- yoji:ask {"id":"tasks-width","title":"Tasks list width"} -->\n<!-- yoji:ask {"id":"inbox-layout","title":"Inbox layout"} -->', createdAt: at(0) },
      { id: 'm2', source: 'user', text: 'Narrow is fine, like the old one.', sender: null, createdAt: at(1) },
      { id: 'm3', source: 'assistant', text: 'Going narrow.\n<!-- yoji:close {"id":"tasks-width"} -->', createdAt: at(2) },
      { id: 'm4', source: 'assistant', text: '<!-- yoji:close {"repo":"lumen/site","number":9} -->', createdAt: at(3) },
    ];
    capy({ items });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages.map((m) => [m.id, m.text, m.closes])).toEqual([['m1', 'Two picks.', undefined], ['m2', 'Narrow is fine, like the old one.', undefined], ['m3', 'Going narrow.', [{ id: 'tasks-width' }]], ['m4', '', [{ repo: 'lumen/site', number: 9 }]]]);
    const shown = settleCards(view.messages, 'Halcyon');
    expect(shown.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(shown[0]!.asks!.map((a) => [a.key, a.state, a.by])).toEqual([['tasks-width', 'closed', 'Halcyon'], ['inbox-layout', 'open', undefined]]);
  });

  it('links drive pictures on a decision card to the files the Captain attached, and leaves those files off the message', async () => {
    const t = await capyTest();
    const marker = { id: 'p6', title: 'First-run layout', images: [{ src: 'drive://captain-halcyon/renders/p6/p6-layout-options.png', alt: 'A and B' }], options: [{ label: 'Centered card', reply: 'p6: A', image: { src: 'drive://captain-halcyon/renders/p6/p6-layout-A.png', alt: 'A' } }, { label: 'Step rail', reply: 'p6: B', image: { src: 'https://example.com/b.png', alt: 'B' } }] };
    const file = (fileId: string, name: string) => ({ file: { fileId, name, mediaType: 'image/png', sizeBytes: 1 } });
    capy({ items: [{
      id: 'm1', source: 'assistant', text: `Which layout?\n<!-- yoji:ask ${JSON.stringify(marker)} -->`, createdAt: at(0),
      attachments: [file('f1', 'p6-layout-options.png'), file('f2', 'p6-layout-A.png'), file('f3', 'notes.pdf')],
      references: [{ location: 'captain-halcyon', path: 'renders/p6/p6-layout-options.png', version: 'v1', fileId: 'f1' }],
    }] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    const [a] = view.messages[0]!.asks!;
    expect(a!.images).toEqual([{ src: 'drive://captain-halcyon/renders/p6/p6-layout-options.png', alt: 'A and B', fileId: 'f1' }]);
    expect(a!.options.map((o) => o.image?.fileId)).toEqual(['f2', undefined]);
    expect(view.messages[0]!.files).toEqual([{ name: 'notes.pdf', mediaType: 'image/png', fileId: 'f3' }]);
  });

  it('links a picture to the file attached from its drive path or its own path, with no drive reference, and leaves those files off the message', async () => {
    const t = await capyTest();
    const marker = { id: 'assets', title: 'Review the assets', images: [{ src: 'drive://user-juniper/renders/launches/cover.png', alt: 'Cover' }, { src: '/home/user/.capy/work/rk3/table-v3.png', alt: 'Table' }, { src: 'drive://user-juniper/renders/launches/hero.png', alt: 'Hero' }] };
    const file = (fileId: string, name: string, sourcePath: string) => ({ file: { fileId, name, mediaType: 'image/png', sizeBytes: 1, sourcePath } });
    capy({ items: [{
      id: 'm1', source: 'assistant', text: `Three to review.\n<!-- yoji:ask ${JSON.stringify(marker)} -->`, createdAt: at(0),
      attachments: [file('f1', 'cover.png', '/home/user/.capy/drive/user-juniper/renders/launches/cover.png'), file('f2', 'table-v3.png', '/home/user/.capy/work/rk3/table-v3.png'), file('f3', 'hero-v2.png', '/home/user/.capy/work/demo3/hero-v2.png')],
    }] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.asks![0]!.images!.map((i) => i.fileId)).toEqual(['f1', 'f2', undefined]);
    expect(view.messages[0]!.files!.map((f) => f.fileId)).toEqual(['f3']);
  });

  it('says where a delivered file lives in Capy Drive, from its reference or its source path', async () => {
    const t = await capyTest();
    capy({ items: [{
      id: 'm1', source: 'assistant', text: 'The PDF is ready.', createdAt: at(0),
      attachments: [
        { file: { fileId: 'f1', name: 'x-viral-formats-report.pdf', mediaType: 'application/pdf', sizeBytes: 1 } },
        { file: { fileId: 'f2', name: 'notes.md', mediaType: 'text/markdown', sizeBytes: 1, sourcePath: '/home/user/.capy/drive/captain-halcyon/notes/notes.md' } },
        { file: { fileId: 'f3', name: 'shot.png', mediaType: 'image/png', sizeBytes: 1, sourcePath: '/tmp/shot.png' } },
      ],
      references: [{ location: 'user-juniper', path: 'renders/launch/x-viral-formats-report.pdf', version: 'v1', fileId: 'f1' }],
    }] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.files).toEqual([
      { name: 'x-viral-formats-report.pdf', mediaType: 'application/pdf', fileId: 'f1', location: 'user-juniper', path: 'renders/launch/x-viral-formats-report.pdf' },
      { name: 'notes.md', mediaType: 'text/markdown', fileId: 'f2', location: 'captain-halcyon', path: 'notes/notes.md' },
      { name: 'shot.png', mediaType: 'image/png', fileId: 'f3' },
    ]);
  });

  it('keeps the title the Captain gave each file, from the attachment or else its drive reference', async () => {
    const t = await capyTest();
    capy({ items: [{
      id: 'm1', source: 'assistant', text: 'Three layouts.', createdAt: at(0),
      attachments: [
        { file: { fileId: 'f1', name: 'tabs.png', mediaType: 'image/png', sizeBytes: 1 }, title: ' A+B: tabs plus grouped by project ' },
        { file: { fileId: 'f2', name: 'c.png', mediaType: 'image/png', sizeBytes: 1 } },
        { file: { fileId: 'f3', name: 'IMG_4821.png', mediaType: 'image/png', sizeBytes: 1 } },
      ],
      references: [{ location: 'captain-halcyon', path: 'renders/c.png', version: 'v1', fileId: 'f2', title: 'C: sidebar only' }],
    }] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages[0]!.files).toEqual([
      { name: 'tabs.png', mediaType: 'image/png', fileId: 'f1', title: 'A+B: tabs plus grouped by project' },
      { name: 'c.png', mediaType: 'image/png', fileId: 'f2', location: 'captain-halcyon', path: 'renders/c.png', title: 'C: sidebar only' },
      { name: 'IMG_4821.png', mediaType: 'image/png', fileId: 'f3' },
    ]);
  });

  it('draws no ship card for a message without a marker', async () => {
    const t = await capyTest();
    capy({ items: [{ id: 'm1', source: 'assistant', text: 'site#244 is merged.', createdAt: at(0) }] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages.some((m) => m.ships || m.asks)).toBe(false);
  });

  it('never lets a secret value reach Convex: no capy function takes one, and a key request stores and logs nothing', async () => {
    const fields = (v: unknown): string[] => {
      if (!v || typeof v !== 'object') return [];
      const o = v as { type?: string; value?: unknown };
      const own = o.type === 'object' && o.value && typeof o.value === 'object' ? Object.keys(o.value) : [];
      return [...own, ...Object.values(v).flatMap(fields)];
    };
    let checked = 0;
    for (const [name, fn] of Object.entries(capyModule)) {
      const args = (fn as { exportArgs?: () => string }).exportArgs?.();
      if (args) checked++;
      if (args) expect(fields(JSON.parse(args)).filter((f) => /^(value|values|secret|token|entries|variables)$/i.test(f)), name).toEqual([]);
    }
    expect(checked).toBeGreaterThan(8);
    const t = await capyTest();
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k));
    const calls = capy({ items: [...clarify, { id: 'toolu_e', source: 'tool', tool: 'environment_request_variables', text: '', createdAt: at(3) }], ask: { key: 'env', kind: 'environment', text: 'Add FIR5726_SCRATCH_TOKEN', causeKey: null }, crew: [crewThread('jam_e', 'Scratch: keys', { key: 'environment', kind: 'environment', text: 'Add FIR5726_SCRATCH_TOKEN', causeKey: null })] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages.at(-1)?.form).toEqual({ kind: 'environment', text: 'Add FIR5726_SCRATCH_TOKEN' });
    expect(answersInYoji(view.crew[0]!.form!)).toBe(false);
    expect(calls.filter((c) => c.method !== 'GET' || /environment-variables/.test(c.path))).toEqual([]);
    expect(logs.flatMap((l) => l.mock.calls)).toEqual([]);
    const stored = await t.run(async (ctx) => Promise.all((['captainHistory', 'capyThreads', 'captains', 'clearedCaptains'] as const).map((table) => ctx.db.query(table).collect())));
    expect(JSON.stringify(stored)).not.toMatch(/environment-variables|"value"/);
  });
});

/** Capy's ask for a decision request, as its API gives it: the key under `ask:`, and the request's title as the text. */
const decisionAsk = { key: 'ask:moves-ship', kind: 'conversation', requestKind: 'conversation', text: 'Ship round 12 moves: studio#23402 cap raise, then all 10', causeKey: null };
/** The transcript around it: the Captain's message, the request_decision row (its title as text), and a later note. */
const decisionItems = [
  { id: 'toolu_r', source: 'tool', tool: 'request_decision', text: 'Ship round 12 moves: studio#23402 cap raise, then all 10', createdAt: at(0) },
  { id: 'm1', source: 'assistant', text: 'All 10 round 12 moves are done and ready for your full review.', createdAt: at(1) },
  { id: 'm2', source: 'assistant', text: 'Here are the 10 previews, in order 01 to 10.', createdAt: at(2) },
];

describe('Capy decision requests in a Captain chat', () => {
  it('draws a decision request as a decision card, not a reply box, even when the API carries only its title', async () => {
    const t = await capyTest();
    capy({ items: decisionItems, ask: decisionAsk as Ask });
    expect((await t.action(api.capy.view, { id: 'cap1' })).ask).toEqual({
      kind: 'decision',
      text: 'Ship round 12 moves: studio#23402 cap raise, then all 10',
      decision: { key: 'moves-ship', options: [{ label: 'Approve', reply: 'go on moves-ship', verb: 'approve' }, { label: 'Deny', reply: 'no on moves-ship', verb: 'deny' }], recommended: false, approval: true },
    });
  });

  it('draws its options as buttons once the ask carries them, the go-or-hold pair as an approval, and a press sends the label', async () => {
    const t = await capyTest();
    const ask = { ...decisionAsk, title: 'Ship round 12 moves: studio#23402 cap raise, then all 10', context: '10 generic on-brand transition moves plus the catalog cap raise to 256, all green and clean.', options: [{ label: 'Ship all', does: 'I merge #23402, then the 10 one at a time at verified heads' }, { label: 'Hold', does: 'Nothing merges; you send notes per move' }], recommended: 0 };
    const calls = capy({ items: decisionItems, ask: ask as unknown as Ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask?.kind).toBe('decision');
    expect(view.ask?.decision).toMatchObject({ key: 'moves-ship', recommended: true, approval: true, context: ask.context });
    expect(view.ask?.decision?.options.map((o) => o.label)).toEqual(['Ship all', 'Hold']);
    expect(answersInYoji(view.ask!)).toBe(true);
    await t.action(api.capy.send, { id: 'cap1', text: view.ask!.decision!.options[0]!.label, clientKey: 'k1' });
    const sent = calls.find((c) => c.method === 'POST');
    expect(sent?.path).toBe('/threads/cap1/message');
    expect(JSON.parse(sent!.body!).text).toBe('Ship all');
  });

  it('leaves the decision to its yoji:ask card when the Captain also marked it under the same id', async () => {
    const t = await capyTest();
    const marked = [...decisionItems.slice(0, 2), { id: 'm2', source: 'assistant', text: 'Your call.\n<!-- yoji:ask {"id":"moves-ship","title":"Ship round 12 moves","options":[{"label":"Ship all"},{"label":"Hold"}]} -->', createdAt: at(2) }, { id: 'm3', source: 'assistant', text: 'Previews follow.', createdAt: at(3) }];
    capy({ items: marked, ask: decisionAsk as Ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toBeNull();
    expect(view.messages.flatMap((m) => m.asks ?? []).map((a) => [a.key, a.options.map((o) => o.label)])).toEqual([['moves-ship', ['Ship all', 'Hold']]]);
  });

  it('fills a request the API sent without options from the options its agent wrote out with it, and answers under the card key', async () => {
    const t = await capyTest();
    const reader = { key: 'ask:yoji-agent-orders-feeder', kind: 'conversation', requestKind: 'conversation', text: 'Let agents read yoji tasks (private, read-only)?', causeKey: null };
    const items = [
      { id: 'toolu_q', source: 'tool', tool: 'request_decision', text: reader.text, createdAt: at(0) },
      { id: 'm1', source: 'assistant', text: 'Scoped.\n\n1. **Go, personal token** (my pick): only your Captains can use it.\n2. **Go, shared token:** any Captain in the org can use it.\n3. **Not yet:** you keep pasting the copy in.', createdAt: at(1) },
    ];
    const calls = capy({ items, ask: reader as Ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask?.decision).toMatchObject({ key: 'yoji-agent-orders-feeder', recommended: true, approval: false, prose: true });
    expect(view.ask?.decision?.options.map((o) => [o.label, o.does, o.reply])).toEqual([
      ['Go, personal token', 'only your Captains can use it.', 'Go, personal token on yoji-agent-orders-feeder'],
      ['Go, shared token', 'any Captain in the org can use it.', 'Go, shared token on yoji-agent-orders-feeder'],
      ['Not yet', 'you keep pasting the copy in.', 'Not yet on yoji-agent-orders-feeder'],
    ]);
    const key = cardSendKey('cap1', 'm1', 'decision:yoji-agent-orders-feeder');
    await t.action(api.capy.send, { id: 'cap1', text: view.ask!.decision!.options[0]!.reply!, clientKey: key });
    const sent = JSON.parse(calls.find((c) => c.method === 'POST')!.body!);
    expect(sent).toMatchObject({ text: 'Go, personal token on yoji-agent-orders-feeder', clientKey: key });
  });

  it('shows a request in full from a yoji:ask marker carrying the request itself, and drops the bottom card', async () => {
    const t = await capyTest();
    const request = { key: 'moves-ship', title: 'Ship round 12 moves', context: 'All 10 are green.\n\n- **Ship all:** merges them\n- **Hold:** nothing merges', options: [{ label: 'Ship all', does: 'I merge #23402, then the 10' }, { label: 'Hold', does: 'Nothing merges' }], recommended: 0 };
    capy({ items: [...decisionItems.slice(0, 1), { id: 'm2', source: 'assistant', text: `Your call.\n<!-- yoji:ask ${JSON.stringify(request)} -->`, createdAt: at(2) }], ask: decisionAsk as Ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toBeNull();
    const [card] = view.messages.flatMap((m) => m.asks ?? []);
    expect(card).toMatchObject({ key: 'moves-ship', title: 'Ship round 12 moves', context: request.context, recommended: true, state: 'open' });
    expect(card!.options.map((o) => [o.label, o.does])).toEqual([['Ship all', 'I merge #23402, then the 10'], ['Hold', 'Nothing merges']]);
  });

  it('gives a crew thread waiting on a decision request its decision card', async () => {
    const t = await capyTest();
    capy({ items: [], crew: [crewThread('jam_r', 'Round 12 review', { key: 'ask:round-review', kind: 'conversation', text: 'Review the 10 round 12 moves and give ship words', causeKey: null })] });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.crew).toEqual([{ id: 'jam_r', title: 'Round 12 review', form: { kind: 'decision', text: 'Review the 10 round 12 moves and give ship words', decision: { key: 'round-review', options: [], recommended: false, approval: false } } }]);
  });
});

/** A Captain's ship asks on Dec 4, as Capy's API gave them: request_decision rows (title only) and final messages with yoji:ship markers. */
const marker847 = '<!-- yoji:ship {"repo":"acme/site","number":847,"title":"Editor: document tabs like yoji\'s","sha":"d99efb28bcdf2c3f35e63a64a9ebe5e9e87887e0","summary":"Adds yoji-style document tabs to the editor with shortcuts, drag to reorder and restore on relaunch."} -->';
const ask847 = { key: 'ask:ship-site-847', kind: 'conversation', requestKind: 'conversation', text: 'Ship acme/site#847 (editor tabs)', causeKey: null };
const dec4 = (h: number, m: number, s = 0) => `2026-12-04T${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}Z`;
const items847 = [
  { id: '01M914AAAAAAAAAAAAAAAAAAA1', source: 'tool', tool: 'request_decision', text: 'Ship acme/site#847 (editor tabs)', createdAt: dec4(18, 19, 12) },
  { id: '01M914AAAAAAAAAAAAAAAAAAA2', source: 'assistant', text: `<@user_r> Editor tabs are ready to ship in acme/site#847. They work like yoji's: Cmd T, Cmd W, Cmd 1 to 9, drag to reorder, and tabs come back on relaunch.\n\n${marker847}`, createdAt: dec4(18, 19, 13) },
  { id: '01M914AAAAAAAAAAAAAAAAAAA3', source: 'assistant', text: 'Word Icon Swap v2 is in your Moves library, with the animated endpoint icons. It shows up when the library reloads.', createdAt: dec4(18, 19, 49) },
];

describe('Ship asks sent as a decision request and a yoji:ship marker (Dec 4)', () => {
  it('draws the ship card from a final message, with nothing in Capy waiting on you', async () => {
    const t = await capyTest();
    capy({ items: items847.slice(1) });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toBeNull();
    expect(view.messages.flatMap((m) => m.ships ?? []).map((x) => [x.repo, x.number, x.state])).toEqual([['acme/site', 847, 'open']]);
  });

  it('shows one card when both paths ask for the same pull request, even with a later message under it', async () => {
    const t = await capyTest();
    capy({ items: items847, ask: ask847 as Ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toBeNull();
    expect(view.messages.flatMap((m) => m.ships ?? []).map((x) => [`${x.repo}#${x.number}`, x.state])).toEqual([['acme/site#847', 'open']]);
  });

  it('pairs a marker with a request by key, and by the repo name and number a short title or key gives', async () => {
    const t = await capyTest();
    const short = '<!-- yoji:ship {"repo":"acme/studio","number":23421,"title":"Word Icon Swap: animated endpoint icons","sha":"cffce6ca3faefb43218a7f96ca601929eef063bd","summary":"Each endpoint icon plays its own site hover animation as the transition, in place of the white band."} -->';
    capy({ items: [{ id: 'm1', source: 'assistant', text: `Move 04 is ready.\n${short}`, createdAt: at(1) }, { id: 'm2', source: 'assistant', text: 'Previews follow.', createdAt: at(2) }], ask: { key: 'ask:ship-studio-23421', kind: 'conversation', text: 'Ship studio#23421 (move 04 animated endpoint icons)', causeKey: null } });
    expect((await t.action(api.capy.view, { id: 'cap1' })).ask).toBeNull();
    const keyed = '<!-- yoji:ship {"key":"yoji-oss-sync-1204","repo":"acme/yoji","number":16,"title":"Sync 6 yoji merges"} -->';
    capy({ items: [{ id: 'm1', source: 'assistant', text: `Sync is ready.\n${keyed}`, createdAt: at(1) }, { id: 'm2', source: 'assistant', text: 'More.', createdAt: at(2) }], ask: { key: 'ask:yoji-oss-sync-1204', kind: 'conversation', text: 'Sync the 6 new yoji merges to open source (acme/yoji)', causeKey: null } });
    expect((await t.action(api.capy.view, { id: 'cap1' })).ask).toBeNull();
  });

  it('shows nothing more once you approved the ship card, while the Captain has yet to withdraw its request', async () => {
    const t = await capyTest();
    capy({ items: [...items847, { id: '01M914AAAAAAAAAAAAAAAAAAA4', source: 'user', text: 'ship it on acme/site#847', createdAt: dec4(18, 28, 38) }], ask: ask847 as Ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toBeNull();
    expect(view.messages.flatMap((m) => m.ships ?? []).map((x) => x.state)).toEqual(['approved']);
  });

  it('makes a request on its own a one-click Approve and Deny, and a tap sends the ship card reply', async () => {
    const t = await capyTest();
    const calls = capy({ items: [items847[0]!, items847[2]!], ask: { ...ask847, key: 'ask:ship-site-845', text: 'Ship acme/site#845' } as Ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toMatchObject({ kind: 'decision', text: 'Ship acme/site#845', decision: { key: 'ship-site-845', approval: true, pull: { repo: 'acme/site', number: 845 } } });
    expect(view.ask!.decision!.options.map((o) => [o.verb, o.reply])).toEqual([['approve', 'ship it on acme/site#845'], ['deny', 'no on acme/site#845']]);
    await t.action(api.capy.send, { id: 'cap1', text: view.ask!.decision!.options[0]!.reply!, clientKey: 'k845' });
    expect(JSON.parse(calls.find((c) => c.method === 'POST')!.body!).text).toBe('ship it on acme/site#845');
  });

  it('gives an unmarked go-or-hold request Approve and Deny even under a message with an unrelated ship card', async () => {
    const t = await capyTest();
    capy({ items: [{ id: 'toolu_s', source: 'tool', tool: 'request_decision', text: 'Sync the 6 new yoji merges to open source (acme/yoji)', createdAt: dec4(18, 10, 49) }, items847[1]!], ask: { key: 'ask:yoji-oss-sync-1204', kind: 'conversation', text: 'Sync the 6 new yoji merges to open source (acme/yoji)', causeKey: null } });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask?.decision?.options.map((o) => o.reply)).toEqual(['go on yoji-oss-sync-1204', 'no on yoji-oss-sync-1204']);
    expect(view.messages.flatMap((m) => m.ships ?? []).map((x) => x.number)).toEqual([847]);
  });
});

describe('Value requests in a Captain chat', () => {
  const env = { key: 'env', kind: 'environment', text: 'Add ORBIT_API_KEY', causeKey: null } as Ask;
  const marker = '<!-- yoji:value {"id":"orbit-key","title":"Orbit API key","name":"ORBIT_API_KEY","summary":"For the nightly sync."} -->';

  it('draws a value card beside the environment request it pairs with, with the marker out of the text', async () => {
    const t = await capyTest();
    capy({ items: [{ id: 'toolu_e', source: 'tool', tool: 'environment_request_variables', text: '', createdAt: at(0) }, { id: 'm1', source: 'assistant', text: `I need the Orbit key.\n${marker}`, createdAt: at(1) }], ask: env });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    const said = view.messages.find((m) => m.id === 'm1')!;
    expect(said.text).toBe('I need the Orbit key.');
    expect(said.values).toEqual([expect.objectContaining({ key: 'orbit-key', name: 'ORBIT_API_KEY', title: 'Orbit API key', store: true, state: 'open' })]);
    expect(view.messages.some((m) => m.form?.kind === 'environment')).toBe(true);
  });

  it('settles on the card\'s reply, which names where the value went, and the environment form goes with it', async () => {
    const t = await capyTest();
    capy({ items: [
      { id: 'toolu_e', source: 'tool', tool: 'environment_request_variables', text: '', createdAt: at(0) },
      { id: 'm1', source: 'assistant', text: marker, createdAt: at(1) },
      { id: 'u1', source: 'user', text: 'set on orbit-key: saved ORBIT_API_KEY to Vault (acme · prod · /).', createdAt: at(2) },
    ], ask: env });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.messages.flatMap((m) => m.values ?? []).map((v) => v.state)).toEqual(['set']);
    expect(view.messages.some((m) => m.form)).toBe(false);
  });

  it('a needs-you message with a value card shows the card, not the reply box', async () => {
    const t = await capyTest();
    capy({ items: [{ id: 'm1', source: 'assistant', text: `Need one value.\n${marker}`, createdAt: at(0) }], ask: { key: 'conversation', kind: 'conversation', text: 'Need one value', causeKey: null } as Ask });
    const view = await t.action(api.capy.view, { id: 'cap1' });
    expect(view.ask).toBeNull();
    expect(view.messages.flatMap((m) => m.values ?? [])).toHaveLength(1);
  });
});
