// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CapyModel, CapyModelList } from '../../shared/capyModels';

const capy = vi.hoisted(() => ({ state: { list: null as CapyModelList | null, error: null as string | null, loading: false }, refresh: vi.fn(), retry: vi.fn() }));
vi.mock('./integrationsData', () => ({ useCapyModels: (on = true) => (on ? { ...capy.state, refresh: capy.refresh, retry: capy.retry } : { list: null, error: null, loading: false, refresh: () => {}, retry: () => {} }) }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
});

const { ModelPicker } = await import('./ModelPicker');

const model = (id: string, name: string): CapyModel => ({ id, name, billing: 'Claude plan', route: 'member_seat', reasoningModes: ['low', 'medium', 'high'], fast: false, pro: false, ultrafast: false });
const list: CapyModelList = { items: [model('anthropic/claude-opus-5-5', 'Claude Opus 5.5')], default: { modelId: 'anthropic/claude-opus-5-5', source: 'personal' } };

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  capy.refresh.mockClear();
});

function render(props: Partial<Parameters<typeof ModelPicker>[0]> = {}) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root!.render(createElement(ModelPicker, { value: { modelId: 'anthropic/claude-opus-5-5', reasoningMode: 'high' }, onChange: vi.fn(), caption: 'Model', ...props })));
  return document.querySelector<HTMLButtonElement>('.mpk-pill')!;
}

describe('ModelPicker', () => {
  it('asks for a fresh catalog each time it opens, not while it sits closed', () => {
    capy.state = { list, error: null, loading: false };
    const pill = render();
    expect(capy.refresh).not.toHaveBeenCalled();
    act(() => pill.click());
    expect(capy.refresh).toHaveBeenCalledTimes(1);
    act(() => pill.click());
    act(() => pill.click());
    expect(capy.refresh).toHaveBeenCalledTimes(2);
  });

  it('keeps the list and the pick on screen while the catalog is read again', () => {
    capy.state = { list, error: null, loading: true };
    const pill = render();
    act(() => pill.click());
    expect(document.querySelector('.mpk-loading')).toBeNull();
    expect(document.body.textContent).toContain('Claude Opus 5.5');
    expect(pill.textContent).toContain('Claude Opus 5.5');
  });

  it('leaves another catalog to its own owner', () => {
    capy.state = { list, error: null, loading: false };
    const pill = render({ models: { list, error: null, loading: false, retry: vi.fn() } });
    act(() => pill.click());
    expect(capy.refresh).not.toHaveBeenCalled();
  });
});
