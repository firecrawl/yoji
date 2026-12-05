// @vitest-environment jsdom
// The cards render and answer with nothing of yoji's app behind them: no store, no integrations, no platform bridge,
// no Convex client, no drafts store and no Markdown of yoji's, only CardHost (or its defaults). Each of those modules
// throws if anything loads it.
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { capyForm } from '../../../shared/captains';

const { loaded } = vi.hoisted(() => ({
  loaded: (name: string) => () => {
    throw new Error(`the cards loaded ${name}`);
  },
}));
vi.mock('../store', loaded('store'));
vi.mock('../integrationsData', loaded('integrationsData'));
vi.mock('../platform', loaded('platform'));
vi.mock('../drafts', loaded('drafts'));
vi.mock('../Markdown', loaded('Markdown'));
vi.mock('../../../shared/integrations', loaded('shared/integrations'));
vi.mock('../../../shared/convexClient', loaded('shared/convexClient'));
vi.mock('convex/react', loaded('convex/react'));
vi.mock('convex/browser', loaded('convex/browser'));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
});

const { AskCard, CardHost, FormCard, ShipCard } = await import('./index');

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});
const render = (el: ReactElement) => {
  root ??= createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root!.render(el));
};
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === name)!;
const labels = () => [...document.querySelectorAll<HTMLButtonElement>('.cap-card-acts button')].map((b) => b.textContent?.trim());
const press = async (name: string) => {
  await act(async () => button(name).click());
};

const ship = { repo: 'acme/widgets', number: 412, title: 'Seek bar for audio', sha: 'abc1234', summary: 'Adds a seek bar.', state: 'open' as const };
const ask = { key: 'pick-header', ref: 'pick-header', title: 'Pick the header layout', summary: 'Both pass checks.', options: [{ label: 'Compact', reply: 'Compact on pick-header' }, { label: 'Roomy', reply: 'Roomy on pick-header' }], other: true, state: 'open' as const };
const approval = capyForm({ key: 'ask:ship-widgets-413', kind: 'conversation', title: 'Ship acme/widgets#413 (tray icon)' })!;
const env = capyForm({ key: 'e', kind: 'environment', text: 'Add an API key so the billing test can run.' })!;

describe('the cards under a bare host', () => {
  it('runs without yoji\'s window bridge', () => {
    expect((window as { yoji?: unknown }).yoji).toBeUndefined();
  });

  it('draws a ship card whose Approve and Deny send their replies, and whose pull request opens through the host', async () => {
    const answer = vi.fn(async () => undefined), openExternal = vi.fn();
    render(createElement(CardHost, { value: { openExternal } }, createElement(ShipCard, { ship, sends: [], answer, retry: () => {} })));
    expect(document.querySelector('.cap-card-t')?.textContent).toBe('Seek bar for audio');
    expect(labels()).toEqual(['Approve', 'Deny']);
    await press('Approve');
    expect(answer).toHaveBeenLastCalledWith('ship it on acme/widgets#412');
    await press('Deny');
    expect(answer).toHaveBeenLastCalledWith('no on acme/widgets#412');
    await press('acme/widgets#412');
    expect(openExternal).toHaveBeenCalledWith('https://github.com/acme/widgets/pull/412');
  });

  it('settles a decided ship card to its quiet line', () => {
    render(createElement(ShipCard, { ship: { ...ship, state: 'approved' }, sends: [], answer: async () => undefined, retry: () => {} }));
    expect(document.querySelector('.cap-card.settled .cap-card-word')?.textContent).toBe('Approved');
  });

  it('words a failed send with the host\'s errorText and offers Try again', async () => {
    const answer = vi.fn(async () => Promise.reject(new Error('offline'))), errorText = vi.fn(() => 'Not connected.');
    render(createElement(CardHost, { value: { errorText } }, createElement(ShipCard, { ship, sends: [], answer, retry: () => {} })));
    await press('Approve');
    expect(errorText).toHaveBeenCalled();
    expect(document.querySelector('.cap-card-err')?.textContent).toBe('Not connected.Try again');
  });

  it('draws a decision card whose options send their replies, and keeps Other… in the host\'s drafts', async () => {
    const answer = vi.fn(async () => undefined);
    render(createElement(AskCard, { ask, sends: [], answer, retry: () => {}, draft: 'ask:pick-header' }));
    expect(labels()).toEqual(['Compact', 'Roomy', 'Other…']);
    await press('Roomy');
    expect(answer).toHaveBeenLastCalledWith('Roomy on pick-header');
    await press('Other…');
    expect(document.querySelector('textarea[data-card-draft="ask:pick-header"]')).not.toBeNull();
  });

  it('gives a go request without options one-click Approve and Deny, and opens Capy through the host', async () => {
    const answer = vi.fn(async () => undefined), openExternal = vi.fn();
    render(createElement(CardHost, { value: { openExternal } }, createElement(FormCard, { form: approval, url: 'https://capy.example/t/1', answer, draft: 'form:1' })));
    expect(labels()).toEqual(['Approve', 'Deny', 'Something else…', 'Open in Capy']);
    await press('Open in Capy');
    expect(openExternal).toHaveBeenCalledWith('https://capy.example/t/1');
    await press('Approve');
    expect(answer).toHaveBeenLastCalledWith('ship it on acme/widgets#413');
    expect(document.querySelector('.cap-form-done')?.textContent).toContain('Approve');
  });

  it('draws a form\'s text with the default plain Markdown, or the host\'s own', () => {
    render(createElement(FormCard, { form: env, url: 'https://capy.example/t/2', draft: 'form:2' }));
    expect(document.querySelector('.cap-form-t')?.textContent).toBe('Add an API key so the billing test can run.');
    expect(labels()).toEqual(['Open in Capy']);
    const Markdown = ({ className, text }: { className?: string; text: string }) => createElement('b', { className }, text.toUpperCase());
    render(createElement(CardHost, { value: { Markdown } }, createElement(FormCard, { form: env, url: 'https://capy.example/t/2', draft: 'form:2' })));
    expect(document.querySelector('b.cap-form-t')?.textContent).toBe('ADD AN API KEY SO THE BILLING TEST CAN RUN.');
  });

  it('takes its words from the host when it passes t', () => {
    render(createElement(CardHost, { value: { t: (key: string) => `[${key}]` } }, createElement(ShipCard, { ship, sends: [], answer: async () => undefined, retry: () => {} })));
    expect(labels()).toEqual(['[agents.card.approve]', '[agents.card.deny]']);
  });
});
