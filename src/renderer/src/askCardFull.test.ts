// @vitest-environment jsdom
// A Capy decision request on its card: the title, then every option with what it does on one line, the recommended one
// first with its tag in the yoji pink (cardAccent.test.ts), then the agent's context folded to its opening prose with a quiet More that
// opens it as Markdown (line breaks and lists). A press answers it with that option's reply. A task shows its link, and
// Done unless the agent is watching.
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
const { AskCard } = await import('./Captains');

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  for (const k of Object.keys(drafts.snapshot())) drafts.clear(k);
  drafts.flush();
});

const request = {
  key: 'yoji-agent-task-reader',
  title: 'Let agents read yoji tasks (private, read-only)?',
  context: 'It is a small private endpoint.\nOne deploy, no app builds.\n\n- **Go, personal token:** only your Captains can use it.\n- **Go, shared token:** any Captain can use it.\n- **Not yet:** keep pasting copy by hand.',
  options: [
    { label: 'Go, personal', does: 'Builds it; token is your personal variable' },
    { label: 'Go, shared', does: 'Same build, token shared org-wide' },
    { label: 'Not yet', does: 'Nothing is built' },
  ],
  recommended: 0,
};
const rowOf = (v: unknown): AskRow => askRows(`<!-- yoji:ask ${JSON.stringify(v)} -->`, [])[0]!;
const draw = (ask: AskRow, sends: CardSend[] = [], answer = vi.fn(async (_: string) => undefined)) => {
  root ??= createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root!.render(createElement(AskCard, { ask, sends, answer, retry: () => undefined, draft: 'ask:test' })));
  return answer;
};
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('.cap-card-choice')];
const actButtons = () => [...document.querySelectorAll<HTMLButtonElement>('.cap-card-acts button')].map((b) => b.textContent?.trim());

describe('a decision card in full', () => {
  it('leads with the title and the options, each with what it does on one line and all of it on hover, and no key', () => {
    draw(rowOf(request));
    expect(document.querySelector('.cap-card-t')?.textContent).toBe(request.title);
    expect(rows().map((b) => [b.querySelector('.cap-card-choice-label')?.textContent, b.querySelector('.cap-card-choice-does')?.textContent, b.title])).toEqual([
      ['Go, personal', 'Builds it; token is your personal variable', 'Builds it; token is your personal variable'],
      ['Go, shared', 'Same build, token shared org-wide', 'Same build, token shared org-wide'],
      ['Not yet', 'Nothing is built', 'Nothing is built'],
    ]);
    expect(document.querySelector('.cap-card-meta')).toBeNull();
    expect(document.querySelector('.cap-card')?.textContent).not.toContain('yoji-agent-task-reader');
    const card = document.querySelector('.cap-card')!;
    expect([...card.children].map((el) => el.className).filter((c) => c.startsWith('cap-card-'))).toEqual(['cap-card-kind', 'cap-card-t', 'cap-card-choices', 'cap-card-ctx-box']);
  });

  it('folds the context to its opening prose, and More opens it as Markdown with its line break and list', () => {
    draw(rowOf(request));
    expect(document.querySelector('.cap-card-lead')?.textContent).toBe('It is a small private endpoint. One deploy, no app builds.');
    expect(document.querySelector('.cap-card-ctx')).toBeNull();
    const more = document.querySelector<HTMLButtonElement>('.cap-card-more-btn')!;
    expect(more.textContent).toBe('More');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    act(() => more.click());
    const ctx = document.querySelector('.cap-card-ctx')!;
    expect(ctx.querySelectorAll('li')).toHaveLength(3);
    expect(ctx.querySelector('li strong')?.textContent).toContain('Go, personal token');
    expect(ctx.textContent).toContain('One deploy, no app builds.');
    expect(ctx.textContent).not.toContain('**');
    expect(document.querySelector('.cap-card-lead')).toBeNull();
    expect(more.textContent).toBe('Less');
    act(() => more.click());
    expect(document.querySelector('.cap-card-ctx')).toBeNull();
  });

  it('shows no More when the context is one short line', () => {
    draw(rowOf({ ...request, context: 'One deploy, no app builds.' }));
    expect(document.querySelector('.cap-card-lead')?.textContent).toBe('One deploy, no app builds.');
    expect(document.querySelector('.cap-card-more-btn')).toBeNull();
  });

  it('marks the recommended option with its tag as a row, never as a lead button', () => {
    draw(rowOf({ ...request, recommended: 1 }));
    const [first, ...others] = rows();
    expect(first!.querySelector('.cap-card-choice-label')?.textContent).toBe('Go, shared');
    expect(first!.className).toBe('cap-card-choice rec');
    expect(first!.querySelector('.cap-card-rec')?.textContent).toBe('Recommended');
    expect(others.every((b) => !b.querySelector('.cap-card-rec') && !b.className.includes('rec'))).toBe(true);
    expect(document.querySelector('.cap-card .pri')).toBeNull();
  });

  it('answers with the option you press, and every row waits while it goes', async () => {
    const ask = rowOf(request);
    const answer = draw(ask);
    await act(async () => rows()[2]!.click());
    expect(answer).toHaveBeenCalledWith('Not yet on yoji-agent-task-reader');
    draw(ask, [{ text: 'Not yet on yoji-agent-task-reader', key: 'card-1', sent: false }], answer);
    expect(rows().every((b) => b.disabled)).toBe(true);
    expect(rows()[2]!.getAttribute('aria-busy')).toBe('true');
  });

  it('folds to what you chose once it went out, with no rows left to press', () => {
    draw(rowOf(request), [{ text: 'Go, personal on yoji-agent-task-reader', key: 'card-1', sent: true }]);
    expect(rows()).toHaveLength(0);
    expect(document.querySelector('.cap-card-word')?.textContent).toBe('Go, personal');
    expect(document.querySelector('.cap-card-what')?.textContent).toBe(request.title);
  });

  it('keeps plain Approve and Deny as buttons when no option says what it does', () => {
    draw(rowOf({ key: 'orbit-render', title: 'Start the Orbit 4K render' }));
    expect(rows()).toHaveLength(0);
    expect(actButtons()).toEqual(['Approve', 'Deny']);
  });
});

describe('a task card', () => {
  const task = { key: 'dns-record', title: 'Add the TXT record in Cloudflare', context: 'Name `_acme`, value in the doc.', link: { label: 'Open Cloudflare', url: 'https://dash.cloudflare.com/x' } };

  it('shows its link and a Done that answers it', async () => {
    const answer = draw(rowOf(task));
    expect(document.querySelector('.cap-card-kind')?.textContent).toBe('Task');
    expect(actButtons()).toEqual(['Done', 'Open Cloudflare']);
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.cap-card-acts button')][0]!.click());
    expect(answer).toHaveBeenCalledWith('done on dns-record');
  });

  it('shows what the agent watches and nothing to press but the link while it watches', () => {
    draw(rowOf({ ...task, watching: 'I check the record every minute and close this when it resolves' }));
    expect(document.querySelector('.cap-card-watch')?.textContent).toBe('I check the record every minute and close this when it resolves');
    expect(actButtons()).toEqual(['Open Cloudflare']);
  });
});
