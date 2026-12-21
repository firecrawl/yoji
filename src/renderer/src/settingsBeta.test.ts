import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const saved = new Map<string, string>();
  globalThis.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) } as Storage;
  Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) });
});
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useSyncExternalStore: (subscribe: () => () => void, get: () => unknown) => react.useSyncExternalStore(subscribe, get, get) };
});

const agents = vi.hoisted(() => ({ connections: null as { kind: string }[] | null }));
vi.mock('./integrationsData', async (original) => ({ ...(await original<typeof import('./integrationsData')>()), useAgentConnections: () => agents.connections }));

import { Settings } from './layers/Settings';
import { setUI } from './store';
import { CANVAS_NAME } from '../../shared/canvasAgent';

const section = (html: string, title: string): string => html.split('<h2 class="st-h2">').find((s) => s.startsWith(`${title}</h2>`)) ?? '';
const general = (): string => {
  setUI({ settingsSection: 'general' });
  return renderToStaticMarkup(createElement(Settings));
};

describe('Settings → General', () => {
  it('has no Beta section and no split view switch, since split view is always on, and no switch for the agents panel anywhere', () => {
    const html = general();
    expect(html).toContain('<h2 class="st-h2">Appearance</h2>');
    expect(section(html, 'Beta')).toBe('');
    expect(html).not.toContain('Split view');
    expect(html).not.toContain('New agents panel');
    expect(html).not.toContain('Turn it off to go back');
  });

  it('has no Density row: the Display menu’s Row height is the one place for it', () => {
    expect(general()).not.toContain('Density');
  });

  it(`has no Capy or Agents rows: Capy’s defaults sit on its card in Agents, and Clear finished chats on ${CANVAS_NAME}’s`, () => {
    agents.connections = [{ kind: 'capy' }];
    const html = general();
    expect(html).not.toContain('Capy default model');
    expect(html).not.toContain('Clear finished chats after');
    expect(section(html, 'Capy')).toBe('');
    expect(section(html, 'Agents')).toBe('');
  });
});
