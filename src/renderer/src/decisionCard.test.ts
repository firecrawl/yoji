// @vitest-environment jsdom
// A Capy decision request (request_decision) in a Captain chat draws its options as buttons, with writing your own
// answer only behind a quiet Something else…, and never as a bare "Your answer…" box.
// A ship request with Ship all and Hold used to show only the box.
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { capyForm, type CapyForm } from '../../shared/captains';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
});

const { drafts } = await import('./drafts');
const { FormCard } = await import('./Captains');

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  for (const k of Object.keys(drafts.snapshot())) drafts.clear(k);
  drafts.flush();
});

const render = (el: ReactElement) => {
  root ??= createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root!.render(el));
};
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.cap-card-acts button')];
const labels = () => buttons().map((b) => b.textContent?.trim());
const button = (name: string) => buttons().find((b) => b.textContent?.trim() === name)!;
const field = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your answer"]');
const choices = () => [...document.querySelectorAll<HTMLButtonElement>('.cap-card-choice')];
const choice = (name: string) => choices().find((b) => b.querySelector('.cap-card-choice-label')?.textContent === name)!;

const ask = { key: 'ask:moves-ship', kind: 'conversation', text: 'Ship round 12 moves: studio#23402 cap raise, then all 10' };
const ship = capyForm({ ...ask, context: '10 generic on-brand transition moves plus the catalog cap raise to 256, all green and clean.', options: [{ label: 'Ship all', does: 'I merge #23402, then the 10 one at a time' }, { label: 'Hold', does: 'Nothing merges; you send notes per move' }], recommended: 0 })!;
const card = (form: CapyForm, answer = vi.fn(async () => undefined)) => {
  render(createElement(FormCard, { form, url: 'https://capy.example/thread/cap1', answer, draft: 'form:test' }));
  return answer;
};

describe('a Capy decision request', () => {
  it('lists Ship all and Hold with what each does, Ship all first and tagged Recommended, and no answer box', () => {
    card(ship);
    expect(choices().map((b) => b.querySelector('.cap-card-choice-label')?.textContent)).toEqual(['Ship all', 'Hold']);
    expect(choices().map((b) => b.querySelector('.cap-card-choice-does')?.textContent)).toEqual(['I merge #23402, then the 10 one at a time', 'Nothing merges; you send notes per move']);
    expect(choice('Ship all').className).toContain('rec');
    expect(choice('Ship all').querySelector('.cap-card-rec')?.textContent).toBe('Recommended');
    expect(choice('Hold').className).not.toContain('rec');
    expect(choice('Hold').querySelector('.cap-card-rec')).toBeNull();
    expect(choice('Ship all').getAttribute('aria-label')).toBe('Ship all. Recommended. I merge #23402, then the 10 one at a time');
    expect(labels()).toEqual(['Something else…', 'Open in Capy']);
    expect(document.querySelector('.cap-card-kind')?.textContent).toContain('Decision');
    expect(field()).toBeNull();
  });

  it('sends the label of the option you press, then says what it sent', async () => {
    const answer = card(ship);
    await act(async () => choice('Ship all').click());
    expect(answer).toHaveBeenCalledWith('Ship all');
    expect(document.querySelector('.cap-form-done')?.textContent).toBe('Sent: Ship all');
  });

  it('opens the answer box only from Something else…, and goes back to the buttons on Cancel', async () => {
    const answer = card(ship);
    act(() => button('Something else…').click());
    expect(field()).not.toBeNull();
    expect(labels()).toContain('Cancel');
    act(() => button('Cancel').click());
    expect(field()).toBeNull();
    expect(choices()).toHaveLength(2);
    expect(labels()).toEqual(['Something else…', 'Open in Capy']);
    expect(answer).not.toHaveBeenCalled();
  });

  it('with no options from Capy and no go-or-hold title, leads with Answer here… and keeps Open in Capy secondary', () => {
    card(capyForm({ key: 'ask:overdue-5-tasks', kind: 'conversation', text: 'Decide what happens to the 5 overdue tasks with no project' })!);
    expect(labels()).toEqual(['Answer here…', 'Open in Capy']);
    expect(button('Answer here…').className).toContain('pri');
    expect(button('Open in Capy').className).not.toContain('pri');
    expect(field()).toBeNull();
    expect(document.querySelector('.cap-form-note')?.textContent).toMatch(/options are in Capy/);
    act(() => button('Answer here…').click());
    expect(field()).not.toBeNull();
  });

  it('with no options from Capy on a ship request, draws one-click Approve and Deny that send the ship card reply', async () => {
    const answer = card(capyForm({ key: 'ask:ship-site-847', kind: 'conversation', text: 'Ship acme/site#847 (document tabs)' })!);
    expect(labels()).toEqual(['Approve', 'Deny', 'Something else…', 'Open in Capy']);
    expect(button('Approve').className).toContain('pri');
    expect(button('Open in Capy').className).not.toContain('pri');
    expect(document.querySelector('.cap-form-note')).toBeNull();
    await act(async () => button('Approve').click());
    expect(answer).toHaveBeenCalledWith('ship it on acme/site#847');
    expect(document.querySelector('.cap-form-done')?.textContent).toBe('Sent: Approve');
  });

  it('with no options from Capy on a go request, Deny answers it by its key', async () => {
    const answer = card(capyForm(ask)!);
    expect(labels()).toEqual(['Approve', 'Deny', 'Something else…', 'Open in Capy']);
    await act(async () => button('Deny').click());
    expect(answer).toHaveBeenCalledWith('no on moves-ship');
  });

  it('keeps a plain needs-you reply as the answer box it was', () => {
    card({ kind: 'reply', text: 'Merge site#250' });
    expect(field()).not.toBeNull();
    expect(labels()).toEqual(['Send↵', 'Open in Capy']);
  });
});
