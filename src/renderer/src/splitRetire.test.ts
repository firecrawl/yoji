// @vitest-environment jsdom
// The split view's old beta switch: gone from Settings, and forgotten on the first launch without it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeTabs } from './tabsModel';
import { retireSplitBeta, SPLIT_BETA_KEY, SPLIT_STORAGE_KEY } from './splitModel';

vi.mock('./agentsUi', () => ({ GridIcon: () => null }));
vi.mock('./integrationsData', () => ({}));
vi.mock('./Captains', () => ({}));

const saved = JSON.stringify({ a: 'home', b: 'cal', axis: 'row', ratio: 0.3 });

const storage = (init: Record<string, string>) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k) };
};

describe('retireSplitBeta', () => {
  it('drops the split of a window that had the beta off, and the switch with it', () => {
    const s = storage({ [SPLIT_BETA_KEY]: '0', [SPLIT_STORAGE_KEY]: saved });
    retireSplitBeta(s);
    expect([...s.m.keys()]).toEqual([]);
  });

  it('keeps the split of a window that had the beta on', () => {
    const s = storage({ [SPLIT_BETA_KEY]: '1', [SPLIT_STORAGE_KEY]: saved });
    retireSplitBeta(s);
    expect(Object.fromEntries(s.m)).toEqual({ [SPLIT_STORAGE_KEY]: saved });
  });

  it('changes nothing once the switch is gone, so later launches keep the splits made since', () => {
    const s = storage({ [SPLIT_STORAGE_KEY]: saved });
    retireSplitBeta(s);
    retireSplitBeta(s);
    expect(Object.fromEntries(s.m)).toEqual({ [SPLIT_STORAGE_KEY]: saved });
  });
});

afterEach(() => localStorage.clear());

async function launch(beta: string | null) {
  localStorage.setItem('yoji.tabs', serializeTabs({ tabs: [{ kind: 'home' }, { kind: 'cal' }], active: 'home' }));
  localStorage.setItem(SPLIT_STORAGE_KEY, saved);
  if (beta !== null) localStorage.setItem(SPLIT_BETA_KEY, beta);
  vi.resetModules();
  await import('./Split');
  return (await import('./splitBridge')).getSplit();
}

describe('the first launch without the beta switch', () => {
  it('opens on one tab for a window that had it off', async () => {
    expect(await launch('0')).toBeNull();
    expect(localStorage.getItem(SPLIT_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(SPLIT_BETA_KEY)).toBeNull();
  });

  it('brings back the split, its ratio and both tabs for a window that had it on', async () => {
    expect(await launch('1')).toEqual({ a: 'home', b: 'cal', axis: 'row', ratio: 0.3 });
    expect(localStorage.getItem(SPLIT_BETA_KEY)).toBeNull();
  });

  it('brings back a split made after the switch went away', async () => {
    expect(await launch(null)).toEqual({ a: 'home', b: 'cal', axis: 'row', ratio: 0.3 });
  });
});
