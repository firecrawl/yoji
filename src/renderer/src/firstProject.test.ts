// @vitest-environment jsdom
// A new account's first project, on the Mac: the sidebar's Projects says what a project is and offers "Create your
// first project", which names it in place and opens it; Settings › Agents does the same for a Capy account with no
// Capy project, with a button that makes one in Capy, instead of a picker with nothing in it.
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentConnection } from '../../shared/agentAdapter';

const data = vi.hoisted(() => ({ capyProjects: [] as { id: string; name: string }[] | Error, created: [] as string[], opened: [] as string[], external: [] as string[], projectId: null as string | null }));
vi.mock('./actions', async (original) => ({
  ...(await original<typeof import('./actions')>()),
  createProject: async (name: string) => (data.created.push(name), 'prj_new'),
  openProject: (id: string) => void data.opened.push(id),
}));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useInboxUnread: () => 0,
  useCaptains: () => ({ captains: [], error: null, refresh: () => undefined }),
  useAgentConnections: () => [capy],
  useIntegrations: () => ({ providers: [], connections: [], calendars: [], ready: true, error: null, source: null }),
  useIntegrationsSource: () => source,
  useModelDefaults: () => ({ workspace: null, agents: {}, projectId: data.projectId }),
  openExternal: (url: string) => void data.external.push(url),
}));

const capy: AgentConnection = { id: 'c1', kind: 'capy', label: 'Capy', status: 'active', capabilities: { start: true, attachments: false, media: false, questions: true, needsYou: true, crew: false, workItems: false, cancel: false } };
const source = { watch: () => () => undefined, capyProjects: () => (data.capyProjects instanceof Error ? Promise.reject(data.capyProjects) : Promise.resolve(data.capyProjects)) };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(document, 'fonts', { value: new EventTarget(), configurable: true });
});

const { setUI } = await import('./store');
const { getModel } = await import('./data');
const { Sidebar } = await import('./Sidebar');
const { SettingsAgents } = await import('./layers/SettingsAgents');

let root: Root | null = null;
const render = async (el: ReactElement) => {
  root ??= createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root!.render(el));
};
const unmount = () => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
};
const projects = () => document.querySelector('.nav.projects')!;

beforeEach(() => {
  Object.assign(data, { capyProjects: [], created: [], opened: [], external: [], projectId: null });
  setUI({ agent: false, agentMin: false, sideHidden: false, page: 'tasks', chat: null, project: null });
});
afterEach(unmount);

describe('the sidebar with no project yet', () => {
  it('says what a project is and offers Create your first project', async () => {
    expect(getModel().projects).toEqual([]);
    await render(createElement(Sidebar));
    expect(projects().querySelector('.pj-first')!.textContent).toBe('A project groups tasks that belong together, like a launch, a client or a trip. Every task goes in one.');
    expect(projects().querySelector('.ni.pj-first-add')!.textContent).toBe('Create your first project');
  });

  it('names the project in place on one click, then creates and opens it', async () => {
    await render(createElement(Sidebar));
    await act(async () => (projects().querySelector('.ni.pj-first-add') as HTMLButtonElement).click());
    const input = projects().querySelector<HTMLInputElement>('input.pj-input')!;
    expect(document.activeElement).toBe(input);
    input.value = ' Launch ';
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(data.created).toEqual(['Launch']);
    expect(data.opened).toEqual(['prj_new']);
  });
});

describe('Settings › Agents with a Capy account that has no project', () => {
  const row = () => [...document.querySelectorAll('.st-row')].find((r) => r.querySelector('b')?.textContent === 'Project')!;

  it('explains a Capy project and opens Capy’s Projects settings to make one', async () => {
    await render(createElement(SettingsAgents));
    expect(row().querySelector('span')!.textContent).toBe('A Capy project gives chats and Captains your GitHub repositories and setup. You don’t have one yet, so they start on a fresh machine without any.');
    expect(row().querySelector('select')).toBeNull();
    await act(async () => (row().querySelector('button') as HTMLButtonElement).click());
    expect(data.external).toEqual(['https://capy.ai/settings/projects']);
  });

  it('keeps the picker once Capy has a project, when one is picked, or when the list could not be read', async () => {
    data.capyProjects = [{ id: 'prj_1', name: 'Studio' }];
    await render(createElement(SettingsAgents));
    expect([...row().querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Capy’s default', 'Studio']);
    unmount();

    Object.assign(data, { capyProjects: [], projectId: 'prj_gone' });
    await render(createElement(SettingsAgents));
    expect(row().querySelector('select')).not.toBeNull();
    unmount();

    Object.assign(data, { capyProjects: new Error('offline'), projectId: null });
    await render(createElement(SettingsAgents));
    expect(row().querySelector('select')).not.toBeNull();
    expect(row().querySelector('span')!.textContent).toBe('Where new chats and Captains are made in Capy.');
  });
});
