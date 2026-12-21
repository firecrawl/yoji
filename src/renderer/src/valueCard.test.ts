// @vitest-environment jsdom
// A value request card on the Mac: a masked field that is never a draft, Generate when the agent asks for a new value,
// and where the value goes. Save hands the value to the main process only, clears the field, and the reply it sends
// names where the value went, never the value. Without the Mac app's bridge the card says to finish on the Mac.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { valueRows, type ValueInput, type ValueResult, type ValueTargets } from '../../shared/valueRequest';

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
const { CardHost, ValueCard } = await import('./cards');

const CANARY = 'canary-Zq7fVb2LmW9xKp4R-secret-value';
const TARGETS: ValueTargets = { store: { name: 'Vault', where: 'acme · prod · /', signedIn: true, fields: [] }, routes: true };

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const row = (o: Record<string, unknown>) => valueRows(`<!-- yoji:value ${JSON.stringify({ id: 'orbit-key', title: 'Orbit API key', name: 'ORBIT_API_KEY', ...o })} -->`, [])[0]!;

async function draw(o: Record<string, unknown>, bridge?: { save: (i: ValueInput) => Promise<ValueResult>; targets?: () => Promise<ValueTargets> }) {
  const answer = vi.fn(async (_text: string) => undefined);
  const values = bridge ? { targets: bridge.targets ?? (async () => TARGETS), configure: async () => TARGETS, signIn: async () => null, save: bridge.save } : undefined;
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(CardHost.Provider, { value: { drafts, ...(values ? { values } : {}) } }, createElement(ValueCard, { row: row(o), sends: [], answer, retry: () => {} }))));
  await act(async () => {});
  return { el, answer };
}

const type = (input: HTMLInputElement, text: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  set.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

describe('ValueCard', () => {
  it('takes the value in a masked field that is never kept as a draft, and says where it goes', async () => {
    const { el } = await draw({ route: 'orders-feed' }, { save: async () => ({ placed: {} }) });
    const input = el.querySelector<HTMLInputElement>('input.cap-value-field')!;
    expect(input.type).toBe('password');
    expect(input.autocomplete).toBe('off');
    expect(input.hasAttribute('data-card-draft')).toBe(false);
    expect(el.querySelector('.cap-value-name')?.textContent).toBe('ORBIT_API_KEY');
    expect(el.querySelector('.cap-value-dest')?.textContent).toContain('Save to Vault · acme · prod · /');
    expect(el.querySelector('.cap-value-dest')?.textContent).toContain('orders-feed route token');
    expect(button(el, 'Save').disabled).toBe(true);
  });

  it('hands the value to the main process, clears the field, and replies without the value', async () => {
    const save = vi.fn(async (_i: ValueInput): Promise<ValueResult> => ({ placed: { store: 'Vault (acme · prod · /)', route: 'orders-feed' } }));
    const { el, answer } = await draw({ route: 'orders-feed' }, { save });
    const input = el.querySelector<HTMLInputElement>('input.cap-value-field')!;
    await act(async () => type(input, CANARY));
    await act(async () => button(el, 'Save').click());
    expect(save).toHaveBeenCalledWith({ name: 'ORBIT_API_KEY', store: true, route: 'orders-feed', value: CANARY });
    expect(answer).toHaveBeenCalledWith('set on orbit-key: saved ORBIT_API_KEY to Vault (acme · prod · /) and set it as the orders-feed route token.');
    expect(el.querySelector<HTMLInputElement>('input.cap-value-field')?.value ?? '').toBe('');
    expect(el.innerHTML).not.toContain(CANARY);
    expect(JSON.stringify(answer.mock.calls)).not.toContain(CANARY);
    expect(JSON.stringify(drafts.snapshot())).not.toContain(CANARY);
    expect(JSON.stringify({ ...localStorage })).not.toContain(CANARY);
  });

  it('clears the field and shows the error when the value can\'t be placed, and sends nothing', async () => {
    const { el, answer } = await draw({}, { save: async () => ({ placed: {}, error: 'Vault refused the save.' }) });
    const input = el.querySelector<HTMLInputElement>('input.cap-value-field')!;
    await act(async () => type(input, CANARY));
    await act(async () => button(el, 'Save').click());
    expect(answer).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Vault refused the save.');
    expect(el.querySelector<HTMLInputElement>('input.cap-value-field')!.value).toBe('');
  });

  it('asks the main process to generate a value, so the window never holds it', async () => {
    const save = vi.fn(async (_i: ValueInput): Promise<ValueResult> => ({ placed: { route: 'orders-feed' } }));
    const { el, answer } = await draw({ generate: true, store: false, route: 'orders-feed' }, { save });
    await act(async () => button(el, 'Generate').click());
    expect(el.querySelector('input.cap-value-field')).toBeNull();
    await act(async () => button(el, 'Save').click());
    expect(save).toHaveBeenCalledWith({ name: 'ORBIT_API_KEY', store: false, route: 'orders-feed', generate: true });
    expect(answer).toHaveBeenCalledWith('set on orbit-key: set it as the orders-feed route token.');
  });

  it('says when the build has no store, and finishes on the Mac without a bridge', async () => {
    const none = await draw({}, { save: async () => ({ placed: {} }), targets: async () => ({ store: null, routes: true }) });
    expect(none.el.querySelector('.cap-value-dest')?.textContent).toContain('This build has no secret store');
    act(() => root?.unmount());
    const phone = await draw({});
    expect(phone.el.querySelector('input')).toBeNull();
    expect(phone.el.textContent).toContain('Finish this on your Mac');
    await act(async () => button(phone.el, 'Not now').click());
    expect(phone.answer).toHaveBeenCalledWith('no on orbit-key');
  });
});
