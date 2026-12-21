// @vitest-environment jsdom
// Two or more decisions in one message on one card (AskGroup): a step each in marker order, the current one open with
// its context in full, its picture across the step and its options, each option's own picture small in its row. A
// pick sends that option's reply, and once it has gone out the step folds to its line and the next one opens. The
// number keys pick and the arrow keys move; a failed send offers Try again; a decided step opens to what you chose.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { askRows, type AskRow } from '../../shared/ask';
import type { CardSend } from '../../shared/cards';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.animate ??= (() => ({ cancel() {}, finished: Promise.resolve() })) as unknown as Element['animate'];
});

const { drafts } = await import('./drafts');
const { AskGroup } = await import('./Captains');

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  for (const k of Object.keys(drafts.snapshot())) drafts.clear(k);
  drafts.flush();
});

const sheet = 'https://example.com/beat2-sheet.png';
const marker = (v: unknown) => `<!-- yoji:ask ${JSON.stringify(v)} -->`;
const message = [
  marker({
    key: 'finance-v5-beat2', step: 'Beat 2 · Earnings call transcripts', title: 'Finance beat 2 (transcripts): pick a frame',
    context: 'My pick is **3, Out of the audio**: a quote lifts out of the waveform.',
    images: [{ src: sheet, alt: 'Beat 2 v5, all 10 frames' }],
    options: [
      { label: '1 Skip to Q&A', does: 'Scrubber jumps to the Q&A', image: { src: sheet, region: [0, 0.1, 0.2, 0.45] } },
      { label: '3 Out of the audio', does: 'Quote lifts out of the waveform', image: { src: sheet, region: [0.4, 0.1, 0.2, 0.45] } },
      { label: '10 The exact moment', does: 'Share a timestamped quote' },
    ],
    recommended: 1,
  }),
  marker({ key: 'finance-v5-beat3', step: 'Beat 3 · Short interest and dark pools', title: 'Finance beat 3: pick a frame', context: 'My pick is **3, Dark-pool tab**.', options: [{ label: '3 Dark-pool tab', does: 'Two tabs' }, { label: '8 Back to 2017', does: 'Your not bad pick' }], recommended: 0 }),
  marker({ key: 'finance-v5-beat4', title: 'Finance beat 4 (Form D): pick a frame', options: [{ label: '7 Mosaic', does: 'One raise, 41% of the week' }, { label: '9 Redaction wipe', does: 'Filing fields wipe in' }], recommended: 0 }),
].join('\n');
const asks = (yours: string[] = []): AskRow[] => askRows(message, yours);
const sent = (text: string, more: Partial<CardSend> = {}): CardSend => ({ text, key: `k:${text}`, sent: true, ...more });

const media = { source: { captainFileUrl: async () => '' }, captainId: 'cap', onShow: vi.fn() };
function draw(rows: AskRow[], sends: CardSend[] = [], opts: { media?: boolean } = {}) {
  const calls: [string, string][] = [];
  const answer = (key: string) => async (text: string) => void calls.push([key, text]);
  const retry = vi.fn();
  root ??= createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root!.render(createElement(AskGroup, { asks: rows, sends, answer, retry, draft: (k: string) => `ask:${k}`, ...(opts.media ? { media } : {}) })));
  return { calls, retry, redraw: (r: AskRow[], s: CardSend[]) => act(() => root!.render(createElement(AskGroup, { asks: r, sends: s, answer, retry, draft: (k: string) => `ask:${k}`, ...(opts.media ? { media } : {}) }))) };
}
const steps = () => [...document.querySelectorAll<HTMLElement>('.cap-group > .cap-step')];
const lines = () => steps().map((s) => s.querySelector('.cap-step-line')!.textContent);
const opened = () => steps().findIndex((s) => s.classList.contains('open'));
const count = () => document.querySelector('.cap-group-count')?.textContent;
const choices = () => [...document.querySelectorAll<HTMLButtonElement>('.cap-step.open .cap-card-choice')];
const key = (k: string) => act(() => void document.querySelector('.cap-group')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));

describe('decisions asked together on one card', () => {
  it('draws one card with a line per decision in marker order, the first open with its context in full above its options', () => {
    draw(asks());
    expect(document.querySelectorAll('.cap-card')).toHaveLength(1);
    expect(document.querySelector('.cap-group-head > .cap-card-kind')?.textContent).toBe('3 decisions0 of 3 answered');
    expect(lines()).toEqual(['1Beat 2 · Earnings call transcripts', '2Beat 3 · Short interest and dark pools', '3Finance beat 4 (Form D): pick a frame']);
    expect(opened()).toBe(0);
    const body = document.querySelector('.cap-step.open .cap-step-body')!;
    expect([...body.children].map((el) => el.className)).toEqual(['cap-card-t', 'md cap-card-ctx cap-step-ctx', 'cap-card-choices']);
    expect(body.querySelector('.cap-card-t')?.textContent).toBe('Finance beat 2 (transcripts): pick a frame');
    expect(body.querySelector('.cap-step-ctx strong')?.textContent).toBe('3, Out of the audio');
    expect(choices().map((b) => [b.querySelector('.cap-card-choice-label')?.textContent, b.classList.contains('rec')])).toEqual([['3 Out of the audio', true], ['1 Skip to Q&A', false], ['10 The exact moment', false]]);
  });

  it('does not repeat the title in the step when it has no step name of its own', () => {
    draw(asks(), [sent('3 Out of the audio on finance-v5-beat2'), sent('3 Dark-pool tab on finance-v5-beat3')]);
    expect(opened()).toBe(2);
    expect(document.querySelector('.cap-step.open .cap-card-t')).toBeNull();
  });

  it('sends the pick as that option\'s reply, keeps the step open while it goes out, then folds it and opens the next', () => {
    const { calls, redraw } = draw(asks());
    act(() => choices()[0]!.click());
    expect(calls).toEqual([['finance-v5-beat2', '3 Out of the audio on finance-v5-beat2']]);
    redraw(asks(), [sent('3 Out of the audio on finance-v5-beat2', { sent: false })]);
    expect(opened()).toBe(0);
    expect(document.querySelector('.cap-step.open')?.getAttribute('aria-busy')).toBe('true');
    expect(choices()[0]!.querySelector('.cap-card-spin')).not.toBeNull();
    expect(choices().every((b) => b.disabled)).toBe(true);
    redraw(asks(), [sent('3 Out of the audio on finance-v5-beat2')]);
    expect(opened()).toBe(1);
    expect(steps()[0]!.classList.contains('done')).toBe(true);
    expect(steps()[0]!.querySelector('.cap-step-word')?.textContent).toBe('3 Out of the audio');
    expect(count()).toBe('1 of 3 answered');
  });

  it('folds to just its lines, each with what you chose, once all are answered', () => {
    draw(asks(['3 Out of the audio on finance-v5-beat2', '8 Back to 2017 on finance-v5-beat3', '7 Mosaic on finance-v5-beat4']));
    expect(opened()).toBe(-1);
    expect(document.querySelector('.cap-step-body')).toBeNull();
    expect(steps().map((s) => s.querySelector('.cap-step-word')?.textContent)).toEqual(['3 Out of the audio', '8 Back to 2017', '7 Mosaic']);
    expect(count()).toBe('All answered');
  });

  it('opens a decided step to its context and options with a check on your pick, and closes it again', () => {
    draw(asks(['8 Back to 2017 on finance-v5-beat3']));
    expect(opened()).toBe(0);
    act(() => steps()[1]!.querySelector<HTMLButtonElement>('.cap-step-line')!.click());
    expect(opened()).toBe(1);
    const more = document.querySelector('.cap-step.open .cap-step-more')!;
    expect(more.querySelector('.cap-card-ctx')?.textContent).toContain('Dark-pool tab');
    expect([...more.querySelectorAll('.cap-card-opts li')].map((li) => [li.textContent, li.classList.contains('chosen')])).toEqual([['3 Dark-pool tab', false], ['8 Back to 2017', true]]);
    expect(document.querySelector('.cap-step.open .cap-card-choices')).toBeNull();
    act(() => steps()[1]!.querySelector<HTMLButtonElement>('.cap-step-line')!.click());
    expect(opened()).toBe(0);
  });

  it('lets you answer a later step first, then goes on from there', () => {
    const { calls, redraw } = draw(asks());
    act(() => steps()[2]!.querySelector<HTMLButtonElement>('.cap-step-line')!.click());
    expect(opened()).toBe(2);
    act(() => choices()[1]!.click());
    expect(calls).toEqual([['finance-v5-beat4', '9 Redaction wipe on finance-v5-beat4']]);
    redraw(asks(), [sent('9 Redaction wipe on finance-v5-beat4')]);
    expect(opened()).toBe(0);
  });

  it('picks with the number keys and moves with the arrow keys while the card has focus', () => {
    const { calls } = draw(asks());
    key('ArrowRight');
    expect(opened()).toBe(1);
    key('ArrowRight');
    key('ArrowRight');
    expect(opened()).toBe(2);
    key('ArrowLeft');
    expect(opened()).toBe(1);
    key('2');
    expect(calls).toEqual([['finance-v5-beat3', '8 Back to 2017 on finance-v5-beat3']]);
    key('9');
    expect(calls).toHaveLength(1);
  });

  it('shows a failed send on its step with Try again, which resends it', () => {
    const { retry } = draw(asks(), [sent('3 Out of the audio on finance-v5-beat2', { sent: false, failed: 'Not connected' })]);
    expect(opened()).toBe(0);
    expect(document.querySelector('.cap-step.open .cap-card-err')?.textContent).toContain('Not connected');
    act(() => document.querySelector<HTMLButtonElement>('.cap-step.open .cap-card-retry')!.click());
    expect(retry).toHaveBeenCalledWith('k:3 Out of the audio on finance-v5-beat2');
  });

  it('draws the sheet across the step and each option\'s frame cropped from it in its row', async () => {
    draw(asks(), [], { media: true });
    await act(async () => void (await Promise.resolve()));
    const hero = document.querySelector<HTMLButtonElement>('.cap-step.open .cap-card-hero')!;
    expect(hero.querySelector('img')?.getAttribute('src')).toBe(sheet);
    const pics = choices().map((b) => b.querySelector<HTMLImageElement>('.cap-card-choice-pic img'));
    expect(pics.map((img) => img?.className ?? null)).toEqual(['cap-card-crop', 'cap-card-crop', null]);
    expect([pics[0]!.style.left, parseFloat(pics[0]!.style.top).toFixed(2), pics[0]!.style.width]).toEqual(['-200%', (-(0.1 / 0.45) * 100).toFixed(2), '500%']);
    expect(document.querySelector('.cap-step.open .cap-card-pics')).toBeNull();
    act(() => hero.click());
    expect(media.onShow).toHaveBeenCalledWith({ images: [{ url: sheet, caption: 'Beat 2 v5, all 10 frames' }], start: 0 });
  });
});

describe('a message with a single decision', () => {
  it('still draws its own card: the chat asks a group of one as an AskCard', () => {
    const chat = readFileSync(resolve(__dirname, 'Captains.tsx'), 'utf8');
    expect(chat).toContain('askGroups(m.asks ?? []).map((g) => {');
    expect(chat).toMatch(/if \(g\.length > 1\) return <AskGroup [^\n]*\/>;\n\s*const x = g\[0\]!;\n\s*return <AskCard key=\{x\.key\} ask=\{x\}/);
  });
});
