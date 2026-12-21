// @vitest-environment jsdom
// Ship and decision cards: the primary action wears the yoji pink (acc-fill under white on-acc, the same
// as every pink button), the lead button on a ship card, a decision card and a Capy request card, and the recommended
// row when a decision lists its options. Every card's eyebrow (its glyph and kind, such as Ship request or Decision)
// is in the accent ink. Deny, Hold, Something else… and every other option stay neutral, and nothing on a card draws a
// ring or a left edge in the accent.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { askRows } from '../../shared/ask';
import { capyForm } from '../../shared/captains';
import type { ShipRow } from '../../shared/ship';
import { valueRows } from '../../shared/valueRequest';

const root = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const css = (p: string) => read(p).replace(/\/\*[^]*?\*\//g, '');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.animate ??= (() => ({ cancel() {}, finished: Promise.resolve() })) as unknown as Element['animate'];
  const style = document.head.appendChild(document.createElement('style'));
  const btn = [...css('src/renderer/src/styles.css').matchAll(/(?:^|})\s*(\.btn(?:\.pri)?)\{([^{}]*)\}/g)].map((m) => `${m[1]}{${m[2]}}`).join('\n');
  const sheet = btn + '\n' + css('src/renderer/src/cards/cards.css').replace(/@(?:keyframes|media)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  style.textContent = sheet.replace(/var\(--([\w-]+)\)/g, (_, name: string) => token(name));
});

const { drafts } = await import('./drafts');
const { AskCard, FormCard, ShipCard, ValueCard } = await import('./Captains');

let view: Root | null = null;
afterEach(() => {
  act(() => view?.unmount());
  view = null;
  document.body.innerHTML = '';
  for (const k of Object.keys(drafts.snapshot())) drafts.clear(k);
  drafts.flush();
});
const draw = (el: ReturnType<typeof createElement>) => {
  view ??= createRoot(document.body.appendChild(document.createElement('div')));
  act(() => view!.render(el));
};
const answer = vi.fn(async (_: string) => undefined);
/** Each custom property as a colour of its own, so jsdom's cascade (which doesn't resolve var()) shows which token won. */
const tokens = new Map<string, string>();
function token(name: string): string {
  if (!tokens.has(name)) tokens.set(name, `rgb(${tokens.size + 1}, ${(tokens.size * 7) % 256}, 3)`);
  return tokens.get(name)!;
}
const fill = (el: Element) => getComputedStyle(el).backgroundColor;
const ink = (el: Element) => getComputedStyle(el).color;
const PINK = token('acc-fill'), ON_PINK = token('on-acc');
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.cap-card-acts button')];
const button = (name: string) => buttons().find((b) => b.textContent?.trim() === name)!;
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('.cap-card-choice')];

const ship: ShipRow = { repo: 'lumen/site', number: 244, title: 'Speaker and seek bar', summary: 'One sentence.', sha: 'abc1234', state: 'open' };
const askOf = (v: unknown) => askRows(`<!-- yoji:ask ${JSON.stringify(v)} -->`, [])[0]!;

describe('the yoji pink on a card', () => {
  it('fills Approve on a ship card and leaves Deny neutral', () => {
    draw(createElement(ShipCard, { ship, sends: [], answer, retry: () => undefined }));
    expect([fill(button('Approve')), ink(button('Approve'))]).toEqual([PINK, ON_PINK]);
    expect([fill(button('Deny')), ink(button('Deny'))]).not.toContain(PINK);
    expect(ink(button('Deny'))).not.toBe(ON_PINK);
  });

  it('fills the lead option on a decision card and leaves the others and Other… neutral', () => {
    draw(createElement(AskCard, { ask: askOf({ key: 'orbit-render', title: 'Start the Orbit 4K render', options: [{ label: 'Start' }, { label: 'Hold' }, { label: 'Skip' }], other: true }), sends: [], answer, retry: () => undefined, draft: 'ask:accent' }));
    expect(buttons().map((b) => [b.textContent?.trim(), fill(b) === PINK])).toEqual([['Start', true], ['Hold', false], ['Skip', false], ['Other…', false]]);
    expect(ink(button('Start'))).toBe(ON_PINK);
  });

  it('fills only the recommended row when a decision lists its options, with its label and tag on the pink', () => {
    draw(createElement(AskCard, { ask: askOf({ key: 'reader', title: 'Let agents read yoji tasks?', options: [{ label: 'Go, personal', does: 'Personal token' }, { label: 'Go, shared', does: 'Shared token' }, { label: 'Not yet', does: 'Nothing is built' }], recommended: 1, other: true }), sends: [], answer, retry: () => undefined, draft: 'ask:rows' }));
    const [rec, ...others] = rows();
    expect(rec!.querySelector('.cap-card-choice-label')?.textContent).toBe('Go, shared');
    expect([fill(rec!), ink(rec!)]).toEqual([PINK, ON_PINK]);
    for (const sel of ['.cap-card-choice-label', '.cap-card-choice-does', '.cap-card-rec']) expect([sel, ink(rec!.querySelector(sel)!)]).toEqual([sel, ON_PINK]);
    expect(others.map((b) => [fill(b), ink(b.querySelector('.cap-card-choice-label')!)])).toEqual(others.map(() => [token('section'), token('text')]));
    expect(fill(button('Other…'))).not.toBe(PINK);
  });

  it('fills the lead option on a Capy request card, and the recommended row when it lists them, and nothing else', () => {
    const ask = { key: 'ask:moves-ship', kind: 'conversation', text: 'Ship round 12 moves' };
    draw(createElement(FormCard, { form: capyForm({ ...ask, options: [{ label: 'Ship all' }, { label: 'Hold' }] })!, url: 'https://capy.example/thread/cap1', answer, draft: 'form:buttons' }));
    expect(buttons().map((b) => [b.textContent?.trim(), fill(b) === PINK])).toEqual([['Ship all', true], ['Hold', false], ['Something else…', false], ['Open in Capy', false]]);
    act(() => view!.unmount());
    view = null;
    draw(createElement(FormCard, { form: capyForm({ ...ask, options: [{ label: 'Ship all', does: 'Merges them' }, { label: 'Hold', does: 'Nothing merges' }], recommended: 0 })!, url: 'https://capy.example/thread/cap1', answer, draft: 'form:rows' }));
    expect(rows().map((b) => fill(b) === PINK)).toEqual([true, false]);
    expect(buttons().map((b) => fill(b) === PINK)).toEqual([false, false]);
  });

  it('keeps the shared pink button: no card rule repaints a lead button, and no card rule rings or edges in the accent', () => {
    const cards = css('src/renderer/src/cards/cards.css');
    expect([...cards.matchAll(/([^{}]*\.pri[^{}]*)\{([^{}]*)\}/g)].filter((m) => /(?:^|;)background(?:-color)?:|(?:^|;)color:/.test(m[2]!)).map((m) => m[1]!.trim())).toEqual([]);
    const actions = [...cards.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((m) => /cap-card-(?:btn|choice|rec)/.test(m[1]!));
    expect(actions.filter((m) => /(?:border|outline|box-shadow)[^;]*var\(--acc/.test(m[2]!)).map((m) => m[1]!.trim())).toEqual([]);
  });
});

describe('the eyebrow on a card', () => {
  const ACC_INK = token('acc-ink');
  const eyebrow = () => document.querySelector('.cap-card-kind')!;
  const glyph = () => eyebrow().querySelector('svg')!;
  const value = valueRows(`<!-- yoji:value ${JSON.stringify({ id: 'orbit-key', title: 'Orbit API key', name: 'ORBIT_API_KEY' })} -->`, [])[0]!;
  const request = { key: 'ask:moves-ship', kind: 'conversation', text: 'Ship round 12 moves' };
  const cards: [string, string, () => ReturnType<typeof createElement>][] = [
    ['ship', 'Ship request', () => createElement(ShipCard, { ship, sends: [], answer, retry: () => undefined })],
    ['decision', 'Decision', () => createElement(AskCard, { ask: askOf({ key: 'orbit-render', title: 'Start the Orbit 4K render', options: [{ label: 'Start' }, { label: 'Hold' }] }), sends: [], answer, retry: () => undefined, draft: 'ask:eyebrow' })],
    ['task', 'Task', () => createElement(AskCard, { ask: askOf({ key: 'dns-record', title: 'Add the TXT record', link: { label: 'Open the DNS panel', url: 'https://dns.example/x' } }), sends: [], answer, retry: () => undefined, draft: 'ask:task-eyebrow' })],
    ['request', '', () => createElement(FormCard, { form: capyForm(request)!, url: 'https://capy.example/thread/cap1', answer, draft: 'form:eyebrow' })],
    ['request decision', '', () => createElement(FormCard, { form: capyForm({ ...request, options: [{ label: 'Ship all' }, { label: 'Hold' }] })!, url: 'https://capy.example/thread/cap1', answer, draft: 'form:eyebrow-buttons' })],
    ['secure value', '', () => createElement(ValueCard, { row: value, sends: [], answer, retry: () => undefined })],
  ];

  it.each(cards)('draws the %s eyebrow, glyph and label, in the accent ink', (_, label, card) => {
    draw(card());
    if (label) expect(eyebrow().textContent).toContain(label);
    expect(eyebrow().textContent?.trim()).not.toBe('');
    expect(glyph().getAttribute('stroke')).toBe('currentColor');
    expect([ink(eyebrow()), ink(glyph())]).toEqual([ACC_INK, ACC_INK]);
    expect(ink(document.querySelector('.cap-card-t, .cap-form-t, .cap-card .md, .cap-card p') ?? document.body)).not.toBe(ACC_INK);
  });

  it('keeps the thread name and the kept-while-writing note on a request eyebrow quiet', () => {
    draw(createElement(FormCard, { form: capyForm(request)!, thread: 'ORB-4', held: true, url: 'https://capy.example/thread/cap1', answer, draft: 'form:eyebrow-held' }));
    expect(ink(eyebrow())).toBe(ACC_INK);
    expect([ink(eyebrow().querySelector('.cap-form-thread')!), ink(eyebrow().querySelector('.cap-form-held')!)]).toEqual([token('text-3'), token('text-3')]);
  });

  it('colours the eyebrow once, at the shared class, with no fill, ring or edge', () => {
    const rules = [...css('src/renderer/src/cards/cards.css').matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((m) => /cap-card-kind/.test(m[1]!));
    expect(rules.map((m) => m[1]!.trim())).toEqual(['.cap-card-kind']);
    expect(rules[0]![2]).toContain('color:var(--acc-ink)');
    expect(rules[0]![2]).not.toMatch(/background|border|outline|box-shadow/);
  });
});
