import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { askDecision, brokenMarkers, closeMarkers, decisionCards, type CardClose } from './ask';
import { askCard, cardNote, cardsNamed, decidedAt, decidedBy, decidedWord, live, settleCards, shipCard, shipFeedback, type CardSend, type NamedCard } from './cards';
import { shipDecision } from './ship';
import { cleanCaptainText, type CaptainMessage } from './captains';
import { radius } from './tokens';

const ship = (o: object) => `<!-- yoji:ship ${JSON.stringify(o)} -->`;
const ask = (o: object) => `<!-- yoji:ask ${JSON.stringify(o)} -->`;
const pr = { repo: 'lumen/site', number: 275, title: 'Pressed states on Mac and phone', sha: '1efda9b4c0', summary: 'Rows and buttons answer a press.' };
const render = { id: 'orbit-render', title: 'Start the Orbit 4K render', summary: 'About 40 minutes on the render box.' };
const endCard = { id: 'end-card', title: 'Pick the end-card line', other: true, options: [{ label: 'Plan in orbit', reply: 'end card: plan in orbit' }, { label: 'Everything, in orbit', reply: 'end card: everything', primary: true }, { label: 'Neither', reply: 'no on end-card' }] };
const text = `Three calls.\n${ship(pr)}\n${ask(render)}\n${ask(endCard)}`;
const open = decisionCards(text, []);
const [pr275] = open.ships, [renderAsk, endAsk] = open.asks;
const send = (text: string, o: Partial<CardSend> = {}): CardSend => ({ text, key: 'k-' + text, sent: false, ...o });

describe('ship card state', () => {
  it('waits on you with nothing sent', () => {
    expect(shipCard(pr275!, [])).toEqual({ phase: 'idle' });
    expect(shipCard(pr275!, [send('something else')])).toEqual({ phase: 'idle' });
  });

  it('is sending while its reply is in the outbox, and settles once the reply has gone out', () => {
    expect(shipCard(pr275!, [send('ship it on lumen/site#275')])).toEqual({ phase: 'sending', reply: 'ship it on lumen/site#275', label: 'Approve', key: 'k-ship it on lumen/site#275' });
    expect(shipCard(pr275!, [send('no on lumen/site#275', { sent: true })])).toMatchObject({ phase: 'denied', reply: 'no on lumen/site#275', label: 'Deny' });
  });

  it('shows a failed reply with the send to retry, and the newest send wins', () => {
    const failed = send('ship it on lumen/site#275', { failed: 'Capy couldn’t be reached' });
    expect(shipCard(pr275!, [failed])).toEqual({ phase: 'error', reply: 'ship it on lumen/site#275', label: 'Approve', error: 'Capy couldn’t be reached', key: failed.key });
    expect(shipCard(pr275!, [failed, send('no on lumen/site#275')]).phase).toBe('sending');
  });

  it('takes the transcript over the outbox, so an answered card stays answered after a reload empties the outbox', () => {
    const [approved] = decisionCards(text, ['ship it on lumen/site#275']).ships;
    expect(shipCard(approved!, [])).toEqual({ phase: 'approved', reply: 'ship it on lumen/site#275', label: 'Approve' });
    expect(shipCard(approved!, [send('no on lumen/site#275', { failed: 'nope' })]).phase).toBe('approved');
  });
});

describe('decision card state', () => {
  it('reads Approve, Deny and the Captain’s own options, with the reply each sent', () => {
    expect(askCard(renderAsk!, [send('go on orbit-render')])).toMatchObject({ phase: 'sending', label: 'Approve', reply: 'go on orbit-render' });
    expect(askCard(renderAsk!, [send('no on orbit-render', { sent: true })])).toMatchObject({ phase: 'denied', label: 'Deny', reply: 'no on orbit-render' });
    expect(askCard(endAsk!, [send('end card: everything', { sent: true })])).toMatchObject({ phase: 'approved', label: 'Everything, in orbit', reply: 'end card: everything' });
    expect(askCard(endAsk!, [send('no on end-card', { sent: true })])).toMatchObject({ phase: 'denied', label: 'Neither' });
  });

  it('keeps Other working: what you wrote is the choice, and its reply is "<ref>: <text>"', () => {
    expect(askCard(endAsk!, [send('end-card: Orbit, everywhere')])).toMatchObject({ phase: 'sending', label: 'Orbit, everywhere', reply: 'end-card: Orbit, everywhere' });
    const [, chosen] = decisionCards(text, ['end-card: Orbit, everywhere']).asks;
    expect(askCard(chosen!, [])).toEqual({ phase: 'approved', label: 'Orbit, everywhere', reply: 'end-card: Orbit, everywhere' });
  });
});

describe('a decided card never shows live buttons again', () => {
  const msg = (id: string, o: Partial<CaptainMessage>): CaptainMessage => ({ id, mine: false, text: '', at: 0, ...o });
  const card = (yours: string[]) => msg('c', { text: 'Three calls.', ...decisionCards(text, yours) });

  it('folds a card whose answer landed on a newer page than the card', () => {
    const earlier = card(['go on orbit-render']);
    expect(earlier.ships?.[0]?.state).toBe('open');
    const [settled] = settleCards([earlier, msg('y1', { mine: true, text: 'go on orbit-render' }), msg('y2', { mine: true, text: 'ship it on lumen/site#275' })]);
    expect(settled!.ships!.map((s) => shipCard(s, []).phase)).toEqual(['approved']);
    expect(settled!.asks!.map((a) => askCard(a, []).phase)).toEqual(['approved', 'idle']);
  });

  it('keeps open cards open after a message of yours about something else, and leaves decided ones decided', () => {
    const [settled] = settleCards([card(['ship it on lumen/site#275']), msg('y1', { mine: true, text: 'Actually, hold everything until Monday.' })]);
    expect(settled!.ships!.map((s) => s.state)).toEqual(['approved']);
    expect(settled!.asks!.map((a) => [a.key, a.state])).toEqual([['orbit-render', 'open'], ['end-card', 'open']]);
  });

  it('shows a card the Captain asked again as replaced on the older message, live on the newer, and folds both once answered', () => {
    const again = msg('c2', { text: 'Still need these.', ...decisionCards(`${ship(pr)}\n${ask(render)}`, []) });
    const chat = [card([]), msg('y1', { mine: true, text: 'Busy, later' }), again];
    const [first, , second] = settleCards(chat);
    expect(first!.ships!.map((s) => s.state)).toEqual(['replaced']);
    expect(first!.asks!.map((a) => [a.key, a.state])).toEqual([['orbit-render', 'replaced'], ['end-card', 'open']]);
    expect(second).toBe(again);
    const done = settleCards([...chat, msg('y2', { mine: true, text: 'go on orbit-render' })]);
    expect(done[0]!.asks!.map((a) => [a.key, a.state])).toEqual([['orbit-render', 'chosen'], ['end-card', 'open']]);
    expect(done[2]!.asks!.map((a) => a.state)).toEqual(['chosen']);
  });

  it('returns messages without new answers unchanged', () => {
    const messages = [card([]), msg('t', { text: 'Captain text' })];
    const out = settleCards(messages);
    expect(out[0]).toBe(messages[0]);
    expect(out[1]).toBe(messages[1]);
  });

  it('never offers buttons for a card the transcript, a later message or a sent reply decided, in any order of sources', () => {
    const decided = [
      shipCard(decisionCards(text, ['no on lumen/site#275']).ships[0]!, []),
      shipCard(settleCards([card([]), msg('y', { mine: true, text: 'ship it on lumen/site#275' })])[0]!.ships![0]!, []),
      shipCard(pr275!, [send('ship it on lumen/site#275', { sent: true })]),
      askCard(decisionCards(text, ['end card: plan in orbit']).asks[1]!, [send('end card: everything', { failed: 'x' })]),
      askCard(renderAsk!, [send('go on orbit-render', { failed: 'x' }), send('go on orbit-render', { sent: true })]),
    ];
    expect(decided.map((s) => [s.phase, live(s.phase)])).toEqual([['denied', false], ['approved', false], ['approved', false], ['approved', false], ['approved', false]]);
    expect([live('idle'), live('sending'), live('error')]).toEqual([true, true, true]);
  });
});

describe('the decided line', () => {
  it('leads with Approved or Denied for those buttons, and with the choice itself otherwise', () => {
    expect(decidedWord(shipCard(pr275!, [send('ship it on lumen/site#275', { sent: true })]))).toBe('Approved');
    expect(decidedWord(shipCard(decisionCards(text, ['no on lumen/site#275']).ships[0]!, []))).toBe('Denied');
    expect(decidedWord(askCard(renderAsk!, [send('go on orbit-render', { sent: true })]))).toBe('Approved');
    expect(decidedWord(askCard(renderAsk!, [send('no on orbit-render', { sent: true })]))).toBe('Denied');
    expect(decidedWord(askCard(endAsk!, [send('end card: everything', { sent: true })]))).toBe('Everything, in orbit');
    expect(decidedWord(askCard(endAsk!, [send('end-card: Orbit, everywhere', { sent: true })]))).toBe('Orbit, everywhere');
  });

  it('is two quiet lines on a quiet pill, the title under the status word (no card surface, at most 48 px on Mac), and never echoes the reply', () => {
    const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');
    const settled = /\.cap-card\.settled\{([^}]*)\}/.exec(read('src/renderer/src/cards/cards.css'))?.[1] ?? '';
    expect(settled).toContain('background:none');
    expect(settled).toContain('box-shadow:none');
    expect(settled).toContain('border-color:transparent');
    expect(settled).toContain('grid-template-columns:16px minmax(0,auto)');
    expect(read('src/renderer/src/cards/cards.css')).toContain('.cap-card.settled>.cap-card-what{grid-column:2}');
    const [top, bottom] = (/padding:(\d+)px \d+px (\d+)px/.exec(settled) ?? []).slice(1).map(Number);
    expect(top! + bottom! + 2 * Number(/line-height:(\d+)px/.exec(settled)?.[1]) + 2).toBeLessThanOrEqual(48);
    const mac = read('src/renderer/src/cards/index.tsx');
    expect(mac).not.toMatch(/<code>\{card\.reply\}<\/code>/);
    expect(mac).not.toContain('cap-card-id');
  });
});

describe('a decided card’s details', () => {
  const msg = (id: string, o: Partial<CaptainMessage>): CaptainMessage => ({ id, mine: false, text: '', at: 0, ...o });
  const at = new Date(2026, 10, 14, 10, 2).getTime(), now = new Date(2026, 10, 14, 17, 30).getTime();
  const chat = [msg('a', { text: 'Before', at: at - 9e5 }), msg('c', { text: 'Three calls.', at: at - 6e5 }), msg('x', { mine: true, text: 'Looks good', at: at - 3e5 }), msg('y', { mine: true, text: 'end card: everything', at }), msg('z', { mine: true, text: 'ship it on lumen/site#275', at: at + 6e4 })];

  it('times the decision by your first later message that answers that card', () => {
    expect(decidedAt(chat, 1, (t) => askDecision(t, endAsk!) !== null)).toBe(at);
    expect(decidedAt(chat, 1, (t) => shipDecision(t, pr275!) !== null)).toBe(at + 6e4);
    expect(decidedAt(chat, 1, (t) => askDecision(t, renderAsk!) !== null)).toBeUndefined();
    expect(decidedAt(chat, 4, (t) => shipDecision(t, pr275!) !== null)).toBeUndefined();
    expect(decidedAt([msg('c', {}), msg('n', { text: 'ship it on lumen/site#275', at })], 0, (t) => shipDecision(t, pr275!) !== null)).toBeUndefined();
  });

  it('says who decided and when: Approved or Denied for those buttons, Chosen for an option', () => {
    expect(decidedBy({ phase: 'approved', label: 'Approve' }, at, now)).toBe('Approved by you · Today 10:02 AM');
    expect(decidedBy({ phase: 'denied', label: 'Deny' }, at, now + 864e5)).toBe('Denied by you · Yesterday 10:02 AM');
    expect(decidedBy({ phase: 'approved', label: 'Everything, in orbit' }, at, now)).toBe('Chosen by you · Today 10:02 AM');
    expect(decidedBy({ phase: 'denied', label: 'Neither' }, undefined, now)).toBe('Chosen by you');
  });
});

describe('cards are drawn from the design system', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');
  it('uses the card surface, hairline, card shadow and the one card radius on Mac, which the phone app shares', () => {
    const rule = /\.cap-card\{([^}]*)\}/.exec(read('src/renderer/src/cards/cards.css'))?.[1] ?? '';
    expect(rule).toContain('background:var(--card)');
    expect(rule).toContain('border:1px solid var(--b1)');
    expect(rule).toContain('box-shadow:inset 0 1px 0 var(--hl),var(--sh-card)');
    expect(rule).toContain(`border-radius:${radius.mac.card}px`);
    expect(radius.mac.card).toBe(radius.phone.card);
  });
});

describe('answering one card of several', () => {
  const msg = (id: string, o: Partial<CaptainMessage>): CaptainMessage => ({ id, mine: false, text: '', at: 0, ...o });
  const four = ['lumen/site#401', 'lumen/site#402', 'lumen/engine#17', 'lumen/docs#9'].map((r) => { const [repo, n] = r.split('#'); return ship({ repo, number: Number(n), title: 'PR ' + r }); }).join('\n');

  it('leaves the other three open, through the Captain’s next message and your next unrelated one', () => {
    const asked = msg('c', { text: 'Four PRs are green.', ...decisionCards(four, ['ship it on lumen/site#402']) });
    const chat = settleCards([asked, msg('y1', { mine: true, text: 'ship it on lumen/site#402' }), msg('n1', { text: 'Merged #402. Three left.' }), msg('y2', { mine: true, text: 'What changed in the docs one?' })]);
    expect(chat[0]!.ships!.map((s) => [s.number, s.state])).toEqual([[401, 'open'], [402, 'approved'], [17, 'open'], [9, 'open']]);
    expect(chat[0]!.ships!.map((s) => live(shipCard(s, [send('ship it on lumen/site#402', { sent: true })]).phase))).toEqual([true, false, true, true]);
  });
});

describe('answering a card in your own words', () => {
  const msg = (id: string, o: Partial<CaptainMessage>): CaptainMessage => ({ id, mine: false, text: '', at: 0, ...o });
  const mine = (id: string, text: string) => msg(id, { mine: true, text });
  const glide = { repo: 'lumen/motion', number: 17799, title: 'Diagonal Glide Wordmark primitive (Savee kX9pQ2z)', sha: '4d3ebc1fae' };
  const drip = { repo: 'lumen/motion', number: 17818, title: 'Ember Drip Type primitive (Savee Zq4rT8w), clean edges', sha: '3a3500ce35' };
  const ticks = { repo: 'lumen/motion', number: 17811, title: 'Crawl Tick Bar primitive (pick 4)', sha: 'ebaaa76e83' };
  const icon = { id: 'panel-icon', title: 'Pick the Agent panel icon', options: [{ label: 'A', reply: 'panel-icon: A' }, { label: 'B', reply: 'panel-icon: B' }] };
  const asked = msg('c', { text: 'Three primitives and a pick.', ...decisionCards(`${ship(glide)}\n${ship(drip)}\n${ship(ticks)}\n${ask(icon)}`, []) });
  const states = (chat: CaptainMessage[]) => { const [m] = settleCards(chat); return [...m!.ships!.map((x) => x.state), ...m!.asks!.map((x) => x.state)]; };

  it('answers each card as you name it, item by item, and leaves the rest open', () => {
    const chat = [asked, msg('n', { text: 'Renders attached.' })];
    expect(states(chat)).toEqual(['open', 'open', 'open', 'open']);
    const killed = [...chat, mine('y1', 'kill and remove: Diagonal Glide Wordmark primitive (Savee kX9pQ2z)')];
    expect(states(killed)).toEqual(['answered', 'open', 'open', 'open']);
    const more = [...killed, msg('n2', { text: 'Closed it.' }), mine('y2', 'ember drip is looking great - can we try some variations in a hot blue?')];
    expect(states(more)).toEqual(['answered', 'answered', 'open', 'open']);
    expect(settleCards(more)[0]!.ships![1]).toMatchObject({ state: 'answered', said: 'ember drip is looking great - can we try some variations in a hot blue?' });
  });

  it('counts the pull request in any form, a token from the title, the whole lead, and a decision’s id', () => {
    const named = (t: string) => states([asked, mine('y', t)]);
    expect(named('lumen/motion#17811 can wait a day')).toEqual(['open', 'open', 'answered', 'open']);
    expect(named('Hold #17811 until Friday')).toEqual(['open', 'open', 'answered', 'open']);
    expect(named('https://github.com/lumen/motion/pull/17818 needs a slower loop')).toEqual(['open', 'answered', 'open', 'open']);
    expect(named('for zq4rt8w, try blue')).toEqual(['open', 'answered', 'open', 'open']);
    expect(named('CRAWL TICK BAR PRIMITIVE: slow the percentage down')).toEqual(['open', 'open', 'answered', 'open']);
    expect(named('let me sleep on panel-icon')).toEqual(['open', 'open', 'open', 'answered']);
  });

  it('closes nothing on a message that names no card', () => {
    for (const t of ['ship', 'yes', 'ok', 'ship it', 'looks good', 'no', 'approve', 'Thanks!', 'what’s next?', 'the primitive looks great', 'crawl', 'can you add a new type?', 'ship #17', 'the panel', 'diagonal']) {
      expect(states([asked, mine('y', t)])).toEqual(['open', 'open', 'open', 'open']);
    }
  });

  it('closes neither card when two open cards share the words you used, until one is named for sure', () => {
    const glow = { repo: 'lumen/motion', number: 17830, title: 'Ember Drip Glow primitive' };
    const both = msg('c', { text: 'Two takes.', ...decisionCards(`${ship(drip)}\n${ship(glow)}`, []) });
    const shipsOf = (chat: CaptainMessage[]) => settleCards(chat)[0]!.ships!.map((x) => x.state);
    expect(shipsOf([both, mine('y', 'ember drip: I like where this is going')])).toEqual(['open', 'open']);
    expect(shipsOf([both, mine('y', 'Ember Drip Glow primitive is the one')])).toEqual(['open', 'answered']);
  });

  it('keeps "ship all" as it was, and a card’s own reply answers only that card', () => {
    expect(states([asked, mine('y', 'ship all')])).toEqual(['approved', 'approved', 'approved', 'open']);
    expect(states([asked, mine('y', 'ship it on lumen/motion#17811')])).toEqual(['open', 'open', 'approved', 'open']);
    expect(states([asked, mine('y', 'panel-icon: like the Diagonal Glide Wordmark primitive')])).toEqual(['open', 'open', 'open', 'chosen']);
  });

  it('only counts your messages after the card, never the Captain’s', () => {
    expect(states([asked, msg('n', { text: 'Diagonal Glide Wordmark primitive is ready, #17818 too.' })])).toEqual(['open', 'open', 'open', 'open']);
    const early = [mine('y0', 'make a Diagonal Glide Wordmark primitive'), asked];
    expect(settleCards(early)[1]!.ships!.map((x) => x.state)).toEqual(['open', 'open', 'open']);
  });

  it('folds a card answered in your words to "Answered", with when you said it', () => {
    const chat = [asked, mine('y', 'kill and remove: Diagonal Glide Wordmark primitive')];
    const row = settleCards(chat)[0]!.ships![0]!;
    const card = shipCard(row, []);
    expect(card).toEqual({ phase: 'answered', label: 'Changes requested', reply: 'kill and remove: Diagonal Glide Wordmark primitive' });
    expect(live(card.phase)).toBe(false);
    expect(decidedWord(card)).toBe('Changes requested');
    expect(decidedBy(card, undefined, 0)).toBe('Changes requested by you');
    expect(cardNote(card)).toBe('“kill and remove: Diagonal Glide Wordmark primitive”');
    const answered = askCard({ ...settleCards([asked, mine('y', 'thinking about panel-icon')])[0]!.asks![0]! }, []);
    expect([answered.phase, decidedWord(answered), decidedBy(answered, undefined, 0)]).toEqual(['answered', 'Answered', 'Answered by you']);
  });

  it('names cards conservatively: a two-word lead needs both words rare, and a short lead never stands alone', () => {
    const c = (title: string): NamedCard => ({ kind: 'ship', repo: 'lumen/site', number: 7, title });
    expect(cardsNamed('fix the header', [c('Fix the header spacing on phones')])).toEqual([]);
    expect(cardsNamed('header spacing looks off', [c('Header Spacing on Phones')])).toEqual([0]);
    expect(cardsNamed('the docs one', [c('PR 401'), c('Docs')])).toEqual([]);
    expect(cardsNamed('yoji: empty states', [c('yoji: empty, loading and offline states (6.2)')])).toEqual([]);
    expect(cardsNamed('empty, loading and offline states look good', [c('yoji: empty, loading and offline states (6.2)')])).toEqual([0]);
  });
});

describe('which messages complete a card', () => {
  const msg = (id: string, o: Partial<CaptainMessage>): CaptainMessage => ({ id, mine: false, text: '', at: 0, ...o });
  const mine = (id: string, text: string) => msg(id, { mine: true, text });
  const width = { id: 'tasks-width', title: 'Tasks list width', options: [{ label: 'Narrow', reply: 'tasks-width: narrow' }, { label: 'Wide', reply: 'tasks-width: wide' }] };
  const layout = { id: 'inbox-layout', title: 'Inbox layout on wide windows', options: [{ label: 'Two columns', reply: 'inbox-layout: two columns' }, { label: 'One column', reply: 'inbox-layout: one column' }] };
  const glide = { repo: 'lumen/motion', number: 17799, title: 'Diagonal Glide Wordmark primitive', sha: '4d3ebc1fae' };
  const picks = msg('c', { text: 'Two layout picks.', at: 1, ...decisionCards(`${ask(width)}\n${ask(layout)}`, []) });
  const states = (chat: CaptainMessage[], id = 'c') => { const m = settleCards(chat, 'Atlas').find((x) => x.id === id)!; return [...(m.asks ?? []), ...(m.ships ?? [])].map((x) => x.state); };
  const closing = (id: string, at: number, closes: CardClose[], text = '') => msg(id, { text, at, closes });

  it('leaves two open cards open after an unrelated message from the agent, at rest or not, and after one of yours', () => {
    expect(states([picks, msg('n', { text: 'The deploy is green.', at: 2 })])).toEqual(['open', 'open']);
    expect(states([picks, msg('n', { text: 'The deploy is green.', at: 2 }), mine('y', 'nice'), msg('n2', { text: 'Thanks.', at: 4 })])).toEqual(['open', 'open']);
    expect(states([picks])).toEqual(['open', 'open']);
  });

  it('still completes a card from your answer: its button, its id and a colon, or a message that names it', () => {
    expect(states([picks, mine('y', 'tasks-width: wide')])).toEqual(['chosen', 'open']);
    expect(states([picks, mine('y', 'inbox-layout: whatever reads best')])).toEqual(['open', 'chosen']);
    expect(states([picks, mine('y', 'the inbox layout on wide windows should match Mail')])).toEqual(['open', 'answered']);
  });

  it('replaces a card the agent asks again in a later message, and keeps the newer one live', () => {
    const again = msg('d', { text: 'Still need the width.', at: 5, ...decisionCards(ask(width), []) });
    const chat = settleCards([picks, msg('n', { text: 'Unrelated.', at: 2 }), again], 'Atlas');
    expect(chat[0]!.asks!.map((a) => [a.key, a.state, a.closedAt])).toEqual([['tasks-width', 'replaced', 5], ['inbox-layout', 'open', undefined]]);
    expect(chat[2]!.asks!.map((a) => a.state)).toEqual(['open']);
    const card = askCard(chat[0]!.asks![0]!, []);
    expect(card).toEqual({ phase: 'replaced' });
    expect([live(card.phase), decidedWord(card), cardNote(card), decidedBy(card, undefined, 0)]).toEqual([false, 'Replaced', 'Asked again below', 'Asked again']);
    const shipped = msg('s', { text: 'One PR.', at: 1, ...decisionCards(ship(glide), []) });
    const re = settleCards([shipped, msg('s2', { text: 'New sha.', at: 3, ...decisionCards(ship({ ...glide, sha: '9b1c2d3e4f' }), []) })]);
    expect(re.map((m) => m.ships![0]!.state)).toEqual(['replaced', 'open']);
  });

  it('closes a card the agent names in a yoji:close marker, and only that card', () => {
    const chat = [picks, mine('y', 'make the inbox match Mail'), closing('n', 6, [{ id: 'tasks-width' }], 'Got it from your note; going narrow.')];
    const m = settleCards(chat, 'Atlas')[0]!;
    expect(m.asks!.map((a) => [a.key, a.state])).toEqual([['tasks-width', 'closed'], ['inbox-layout', 'open']]);
    expect(m.asks![0]).toMatchObject({ by: 'Atlas', closedAt: 6 });
    const card = askCard(m.asks![0]!, []);
    expect(card).toEqual({ phase: 'closed', by: 'Atlas' });
    expect([decidedWord(card), cardNote(card), decidedBy(card, undefined, 0)]).toEqual(['Closed', 'Closed by Atlas', 'Closed by Atlas']);
    const shipped = msg('s', { text: 'One PR.', at: 1, ...decisionCards(ship(glide), []) });
    expect(settleCards([shipped, closing('n', 2, [{ repo: 'Lumen/Motion', number: 17799 }])], 'Atlas')[0]!.ships![0]).toMatchObject({ state: 'closed', by: 'Atlas', closedAt: 2 });
    expect(settleCards([shipped, closing('n', 2, [{ repo: 'lumen/motion', number: 17798 }])])[0]!.ships![0]!.state).toBe('open');
  });

  it('ignores a close marker before the card or in one of your own messages, and keeps an answered card as it was', () => {
    expect(states([closing('n0', 0, [{ id: 'tasks-width' }]), picks], 'c')).toEqual(['open', 'open']);
    expect(states([picks, msg('y', { mine: true, text: 'x', closes: [{ id: 'tasks-width' }] })])).toEqual(['open', 'open']);
    expect(states([picks, mine('y', 'tasks-width: wide'), closing('n', 3, [{ id: 'tasks-width' }, { id: 'inbox-layout' }])])).toEqual(['chosen', 'closed']);
  });

  it('drops a message that was only a close marker from the chat, and keeps one with text', () => {
    const out = settleCards([picks, closing('n', 2, [{ id: 'tasks-width' }])]);
    expect(out.map((m) => m.id)).toEqual(['c']);
    expect(settleCards([picks, closing('n', 2, [{ id: 'tasks-width' }], 'Closing the width pick.')]).map((m) => m.id)).toEqual(['c', 'n']);
  });

  it('notes what you said in your own words, cut at a word when it runs long', () => {
    expect(cardNote({ phase: 'answered', reply: '  for the drip,\n match it  ' })).toBe('“for the drip, match it”');
    const long = 'for keep the fire burning it needs to look exactly like the original reference with the finer details';
    expect(cardNote({ phase: 'answered', reply: long })).toBe('“for keep the fire burning it needs to look exactly like the…”');
    expect(cardNote({ phase: 'approved', reply: 'ship it on lumen/motion#17799' })).toBeUndefined();
  });
});

describe('the yoji:close marker', () => {
  it('reads a decision id or a pull request, and says why a broken one was skipped', () => {
    const text = 'Done.\n<!-- yoji:close {"id":"tasks-width"} -->\n<!-- yoji:close {"repo":"lumen/site","number":244} -->\n<!-- yoji:close {"number":3} -->\n<!-- yoji:close nope -->';
    expect(closeMarkers(text).closes).toEqual([{ id: 'tasks-width' }, { repo: 'lumen/site', number: 244 }]);
    expect(closeMarkers(text).broken.map((b) => b.split(': ').pop())).toEqual(['needs "id", or "repo" and "number"', 'not JSON']);
    expect(brokenMarkers(text)).toHaveLength(2);
    expect(cleanCaptainText(text)).toBe('Done.');
  });
});

describe('typed feedback on a ship card (#439)', () => {
  const msg = (id: string, o: Partial<CaptainMessage>): CaptainMessage => ({ id, mine: false, text: '', at: 0, ...o });
  const mine = (id: string, text: string, at = 0) => msg(id, { mine: true, text, at });
  const counter = { repo: 'lumen/site', number: 438, title: 'yoji: needs-you counter clears once an ask is answered, and when you open the chat', sha: '857acb655f', summary: 'The Captain needs-you count drops once an ask is answered, relayed, closed, superseded or archived, and opening the chat takes still-open asks off the count.' };
  const panel = { repo: 'lumen/site', number: 439, title: 'yoji: agents panel beta (Agents, Chats, Capy model picker, live status) behind a flag', sha: '83ee146b7a', summary: 'Adds an off-by-default New agents panel (beta): Agents and Chats sections with live status lines, Make this an agent, and a Capy-catalog model picker with workspace and agent defaults.' };
  const feedback = 'i feel like the model selector should be placed more like this like capy does it. I also think we should have a placeholder "Ask anything" in an empty chat box like they do';
  const asked = (id: string, pr: object, at: number) => msg(id, { text: 'Ship or hold?', at, ...decisionCards(ship(pr), []) });
  const ships = (chat: CaptainMessage[]) => settleCards(chat, 'Halcyon').flatMap((m) => (m.ships ?? []).map((s) => [s.number, s.state]));

  it('closes the only open card as Changes requested, with your words on it', () => {
    const [m] = settleCards([asked('c', panel, 1), mine('y', feedback, 2)]);
    const row = m!.ships![0]!, card = shipCard(row, []);
    expect(row).toMatchObject({ state: 'answered', said: feedback });
    expect([card.phase, live(card.phase), decidedWord(card), decidedBy(card, undefined, 0)]).toEqual(['answered', false, 'Changes requested', 'Changes requested by you']);
    expect(cardNote(card)).toBe('“i feel like the model selector should be placed more like…”');
  });

  it('replays #439: of two open cards it closes only the one the feedback is about, and the other waits for its own answer', () => {
    const chat = [asked('c1', counter, 1), msg('r', { text: '#436 is live.', from: 'Engineer → Halcyon', at: 2 }), asked('c2', panel, 3), mine('y1', feedback, 4)];
    expect(ships(chat)).toEqual([[438, 'open'], [439, 'answered']]);
    expect(ships([...chat, mine('y2', 'ship it on lumen/site#438', 5)])).toEqual([[438, 'approved'], [439, 'answered']]);
  });

  it('never closes a card on unrelated chatter, a single shared word, or a message that isn’t your first since the card', () => {
    const one = [asked('c', panel, 1)];
    for (const t of ['Also, how are we looking for lumen.example and orbit.example? What’s the latest? Be concise and clear', 'I gave my feedback directly to Bramble.', 'can you check the Asana panel sync?', 'looks good', 'Thanks!']) expect(ships([...one, mine('y', t, 2)])).toEqual([[439, 'open']]);
    expect(ships([...one, mine('y1', 'nice', 2), mine('y2', feedback, 3)])).toEqual([[439, 'open']]);
    expect(ships([...one, mine('y1', 'Also, how are we looking for lumen.example?', 2), msg('n', { text: 'Both are healthy.', at: 3 }), mine('y2', feedback, 4)])).toEqual([[439, 'open']]);
  });

  it('closes neither of two cards it fits equally, nor a decision card, and leaves the batch forms as they were', () => {
    const twin = { ...panel, number: 440, title: 'yoji: agents panel beta (Agents, Chats, Capy model picker, live status) on phones' };
    const both = msg('c', { text: 'Two PRs.', at: 1, ...decisionCards(`${ship(panel)}\n${ship(twin)}`, []) });
    expect(ships([both, mine('y', feedback, 2)])).toEqual([[439, 'open'], [440, 'open']]);
    const pick = msg('c', { text: 'Pick one.', at: 1, ...decisionCards(ask({ id: 'model-picker', title: 'Capy model picker placement', summary: 'Where the model selector sits in the chat box.' }), []) });
    expect(settleCards([pick, mine('y', feedback, 2)])[0]!.asks!.map((a) => a.state)).toEqual(['open']);
    expect(ships([both, mine('y', 'ship all', 2)])).toEqual([[439, 'approved'], [440, 'approved']]);
  });

  it('matches the summary as well as the title, and ignores plural endings and case', () => {
    expect(shipFeedback('Workspace DEFAULTS should be per agent', [panel])).toBe(0);
    expect(shipFeedback('the counter is fine', [counter, panel])).toBeUndefined();
    expect(shipFeedback('the counter never drops', [counter, panel])).toBe(0);
  });
});

describe('a ship card asked again at a new head', () => {
  const msg = (id: string, o: Partial<CaptainMessage>): CaptainMessage => ({ id, mine: false, text: '', at: 0, ...o });
  const panel = { repo: 'lumen/site', number: 439, title: 'Agents panel beta with a Capy model picker', sha: '83ee146b7a', summary: 'Agents and Chats sections and a model picker.' };
  const asked = (id: string, sha: string, at: number) => msg(id, { text: 'Ship or hold?', at, ...decisionCards(ship({ ...panel, sha }), []) });

  it('shows the older card as Superseded by the new sha, and the newer one live', () => {
    const chat = settleCards([asked('c1', '83ee146b7a', 1), asked('c2', '9b1c2d3e4f', 5)]);
    expect(chat.map((m) => m.ships![0]!.state)).toEqual(['replaced', 'open']);
    expect(chat[0]!.ships![0]).toMatchObject({ head: '9b1c2d3', closedAt: 5 });
    const card = shipCard(chat[0]!.ships![0]!, []);
    expect(card).toEqual({ phase: 'replaced', head: '9b1c2d3' });
    expect([live(card.phase), decidedWord(card), cardNote(card), decidedBy(card, undefined, 0)]).toEqual([false, 'Superseded', 'New head 9b1c2d3 below', 'Superseded by 9b1c2d3']);
  });

  it('still says Replaced when the sha didn’t move or wasn’t given', () => {
    const same = settleCards([asked('c1', '83ee146b7a', 1), asked('c2', '83ee146b7a', 5)])[0]!.ships![0]!;
    expect([same.state, same.head, decidedWord(shipCard(same, []))]).toEqual(['replaced', undefined, 'Replaced']);
    const bare = msg('c3', { text: 'Again.', at: 6, ...decisionCards(ship({ repo: panel.repo, number: panel.number, title: panel.title }), []) });
    expect(decidedWord(shipCard(settleCards([asked('c1', '83ee146b7a', 1), bare])[0]!.ships![0]!, []))).toBe('Replaced');
  });

  it('keeps Changes requested on the older card when your feedback came before the new head, and leaves the new card open', () => {
    const chat = settleCards([asked('c1', '83ee146b7a', 1), msg('y', { mine: true, text: 'the model picker should sit on the bottom row like Capy', at: 2 }), asked('c2', '9b1c2d3e4f', 5)]);
    expect(chat.flatMap((m) => (m.ships ?? []).map((s) => s.state))).toEqual(['answered', 'open']);
    expect(decidedWord(shipCard(chat[0]!.ships![0]!, []))).toBe('Changes requested');
    const named = settleCards([asked('c1', '83ee146b7a', 1), msg('y', { mine: true, text: 'lumen/site#439 needs a placeholder', at: 2 }), asked('c2', '9b1c2d3e4f', 5)]);
    expect(named.flatMap((m) => (m.ships ?? []).map((s) => s.state))).toEqual(['answered', 'open']);
  });

  it('answers only the new card for feedback after the re-ask, and one Approve folds both', () => {
    const chat = [asked('c1', '83ee146b7a', 1), asked('c2', '9b1c2d3e4f', 5)];
    const after = settleCards([...chat, msg('y', { mine: true, text: 'the model picker should sit on the bottom row like Capy', at: 6 })]);
    expect(after.flatMap((m) => (m.ships ?? []).map((s) => s.state))).toEqual(['replaced', 'answered']);
    const approved = settleCards([...chat, msg('y', { mine: true, text: 'ship it on lumen/site#439', at: 6 })]);
    expect(approved.flatMap((m) => (m.ships ?? []).map((s) => s.state))).toEqual(['approved', 'approved']);
  });
});

describe('closing a card with yoji:close, as a Captain writes it', () => {
  const msg = (id: string, o: Partial<CaptainMessage>): CaptainMessage => ({ id, mine: false, text: '', at: 0, ...o });
  const panel = { repo: 'lumen/site', number: 439, title: 'Agents panel beta', sha: '83ee146b7a' };
  const pick = { id: 'orb-12-cut1', title: 'Launch film, first cut' };
  const asked = msg('c', { text: 'Two asks.', at: 1, ...decisionCards(`${ship(panel)}\n${ask(pick)}`, []) });
  const closing = (text: string) => msg('n', { text: cleanCaptainText(text), at: 7, closes: closeMarkers(text).closes });

  it('closes a ship card by repo and number, in any case and with the number as a string, and nothing else', () => {
    for (const marker of ['<!-- yoji:close {"repo":"lumen/site","number":439} -->', '<!--yoji:close{"repo":"Lumen/Site","number":"439"}-->']) {
      const m = settleCards([asked, closing(`I've closed the old #439 card.\n\n${marker}`)], 'Halcyon')[0]!;
      expect([m.ships![0]!.state, m.asks![0]!.state]).toEqual(['closed', 'open']);
      expect(cardNote(shipCard(m.ships![0]!, []))).toBe('Closed by Halcyon');
    }
    expect(settleCards([asked, closing('<!-- yoji:close {"repo":"lumen/site","number":438} -->')])[0]!.ships![0]!.state).toBe('open');
  });

  it('closes a decision card by its id, and hides both markers from the text', () => {
    const text = 'Got it.\n\n<!-- yoji:close {"id":"orb-12-cut1"} -->\n<!-- yoji:close {"repo":"lumen/site","number":439} -->';
    expect(closeMarkers(text).closes).toEqual([{ id: 'orb-12-cut1' }, { repo: 'lumen/site', number: 439 }]);
    expect(cleanCaptainText(text)).toBe('Got it.');
    const m = settleCards([asked, closing(text)], 'Halcyon')[0]!;
    expect([m.ships![0]!.state, m.asks![0]!.state]).toEqual(['closed', 'closed']);
  });
});


describe('a typed message is read without its HTML comments', () => {
  const msg = (id: string, o: Partial<CaptainMessage>): CaptainMessage => ({ id, mine: false, text: '', at: 0, ...o });
  const mine = (id: string, text: string, at = 2) => msg(id, { mine: true, text, at });
  const editor = { repo: 'lumen/site', number: 512, title: 'Editor context panel with document outline', sha: 'b7c41e09aa', summary: 'Shows the open document outline and the current selection beside the editor.' };
  const twin = { ...editor, number: 513, title: 'Release notes for the spring launch', sha: 'c1d2e3f4a5', summary: 'Writes the release notes page.' };
  const context = '<!-- app:context {"app":"editor","document":"launch.md","selection":"outline panel","question":"hold or wait?"} -->';
  const asked = (...prs: object[]) => msg('c', { text: 'Ship or hold?', at: 1, ...decisionCards(prs.map(ship).join('\n'), []) });
  const ships = (chat: CaptainMessage[]) => settleCards(chat, 'Halcyon').flatMap((m) => (m.ships ?? []).map((s) => [s.number, s.state]));

  it('leaves the card open when only the hidden context shares words with it', () => {
    expect(ships([asked(editor), mine('y', `Make the statement land a beat earlier\n\n${context}`)])).toEqual([[512, 'open']]);
    expect(ships([asked(editor), mine('y', `${context}\nMake the statement land a beat earlier`)])).toEqual([[512, 'open']]);
  });

  it('still folds the card on feedback that is about it, with or without a marker, and quotes only what you typed', () => {
    const feedback = 'The document outline should sit on the left of the editor';
    expect(ships([asked(editor), mine('y', feedback)])).toEqual([[512, 'answered']]);
    const [m] = settleCards([asked(editor), mine('y', `${feedback}\n${context}`)]);
    expect(m!.ships![0]).toMatchObject({ state: 'answered', said: feedback });
  });

  it('still approves "ship it on owner/repo#N" and a batch approval with a comment after it', () => {
    expect(ships([asked(editor, twin), mine('y', `ship it on lumen/site#512 ${context}`)])).toEqual([[512, 'approved'], [513, 'open']]);
    expect(ships([asked(editor, twin), mine('y', `${context}ship it on lumen/site#513`)])).toEqual([[512, 'open'], [513, 'approved']]);
    expect(ships([asked(editor, twin), mine('y', `ship all ${context}`)])).toEqual([[512, 'approved'], [513, 'approved']]);
    expect(ships([asked(editor, twin), mine('y', `I approve all of the cards\n${context}`)])).toEqual([[512, 'approved'], [513, 'approved']]);
    expect(ships([asked(editor), mine('y', `lgtm, ship it ${context}`)])).toEqual([[512, 'approved']]);
  });

  it('reads the decision options and the server rows the same way', () => {
    const pick = { id: 'outline-side', title: 'Pick the outline side', options: [{ label: 'Left', reply: 'outline-side: left' }, { label: 'Right', reply: 'outline-side: right' }] };
    const cards = decisionCards(`${ship(editor)}\n${ask(pick)}`, [`${context}\nship it on lumen/site#512`, `outline-side: right ${context}`]);
    expect([cards.ships[0]!.state, cards.asks[0]!.state, cards.asks[0]!.chosen]).toEqual(['approved', 'chosen', 'Right']);
    const open = decisionCards(ask(pick), []).asks[0]!;
    expect(askCard(open, [send(`${context}outline-side: left`)])).toMatchObject({ phase: 'sending', label: 'Left' });
    expect(shipCard(decisionCards(ship(editor), []).ships[0]!, [send(`${context}\nno on lumen/site#512`)])).toMatchObject({ phase: 'sending', label: 'Deny' });
  });

  it('counts a message that is only a comment as empty: it answers nothing and leaves your next message first', () => {
    expect(ships([asked(editor), mine('y', context)])).toEqual([[512, 'open']]);
    expect(ships([asked(editor), mine('y1', context, 2), mine('y2', 'The document outline should sit on the left of the editor', 3)])).toEqual([[512, 'answered']]);
    expect(decidedAt([asked(editor), mine('y1', context, 2), mine('y2', 'ship all', 3)], 0, (t) => t === 'ship all')).toBe(3);
  });

  it('leaves a Captain’s own yoji:ship, yoji:ask and yoji:close markers as they were', () => {
    const pick = { id: 'outline-side', title: 'Pick the outline side' };
    const text = `Two asks.\n${context}\n${ship(editor)}\n${ask(pick)}`;
    const cards = decisionCards(text, []);
    expect([cards.ships.map((s) => [s.number, s.sha, s.state]), cards.asks.map((a) => [a.key, a.state])]).toEqual([[[512, 'b7c41e0', 'open']], [['outline-side', 'open']]]);
    const close = `Closed.\n${context}\n<!-- yoji:close {"repo":"lumen/site","number":512} -->\n<!-- yoji:close {"id":"outline-side"} -->`;
    expect(closeMarkers(close).closes).toEqual([{ repo: 'lumen/site', number: 512 }, { id: 'outline-side' }]);
    const m = settleCards([msg('c', { text: 'Two asks.', at: 1, ...cards }), msg('n', { text: cleanCaptainText(close), at: 2, closes: closeMarkers(close).closes })], 'Halcyon')[0]!;
    expect([m.ships![0]!.state, m.asks![0]!.state]).toEqual(['closed', 'closed']);
  });
});
