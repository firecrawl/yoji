import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./integrationsData', () => ({}));
vi.mock('./agentsUi', () => ({}));
vi.mock('./Captains', () => ({}));
const { FLIGHT_CHAT_MIN, FLIGHT_NARROW, FLIGHT_W, PANE_MIN, flightRoom, flightView } = await import('./InFlight');
const { LIST_DEFAULT, LIST_MIN } = await import('./ListRail');

const css = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

// In flight docked: the 300 px panel and its 8 px right margin, beside the main panel's 8 px right margin and 2 px of border.
const DOCK = 318;

describe('In flight docked at every window width', () => {
  it('asks a 960 px window with the 84 px rail for 1202 px on opening over Agents, and lets it go no narrower than 962', () => {
    const win = 960, list = win - 84 - DOCK;
    expect(flightRoom(win, list, true)).toEqual({ min: 84 + DOCK - (FLIGHT_W - FLIGHT_NARROW) + LIST_MIN + PANE_MIN, want: 84 + DOCK + LIST_DEFAULT + FLIGHT_CHAT_MIN });
    expect(flightRoom(win, list, true)).toEqual({ min: 962, want: 1202 });
  });

  it('asks for nothing more than the window has when the chat already gets its 420 px', () => {
    const win = 1440, list = win - 236 - DOCK;
    const room = flightRoom(win, list, true);
    expect(room.want).toBeLessThanOrEqual(win);
    expect(room.min).toBe(236 + DOCK - (FLIGHT_W - FLIGHT_NARROW) + LIST_MIN + PANE_MIN);
  });

  it('asks the same of a window whose In flight has already narrowed, measured at its width then', () => {
    expect(flightRoom(1078, 620, true, FLIGHT_CHAT_MIN, FLIGHT_NARROW)).toEqual(flightRoom(1138, 620, true));
    expect(flightRoom(1078, 620, true, FLIGHT_CHAT_MIN, FLIGHT_NARROW).min).toBe(1078);
  });

  it('gives a view without a list, such as Tasks, 420 px at the narrowest', () => {
    expect(flightRoom(900, 900 - 84 - DOCK, false)).toEqual({ min: 84 + DOCK + 420, want: 84 + DOCK + 420 });
  });

  it('counts the sidebar: a wider one asks for a wider window by the same amount', () => {
    const narrow = flightRoom(1100, 1100 - 84 - DOCK, true), wide = flightRoom(1100, 1100 - 300 - DOCK, true);
    expect(wide.min - narrow.min).toBe(216);
    expect(wide.want - narrow.want).toBe(216);
  });

  it('measures the list and chat together beside a list, and the whole view where there is none', () => {
    const body = { querySelector: (s: string) => (s === ':scope > .ibx-list' ? {} : null) };
    const el = (found: Record<string, unknown>) => ({ querySelector: (s: string) => found[s] ?? null }) as unknown as HTMLElement;
    expect(flightView(el({ '.ibx-pane': { parentElement: body }, '.split-pane.live > .view': 'view' }))).toEqual({ el: body, list: true });
    expect(flightView(el({ '.ibx-pane': { parentElement: { querySelector: () => null } }, '.split-pane.live > .view': 'view' }))).toEqual({ el: 'view', list: false });
    const panel = el({});
    expect(flightView(panel)).toEqual({ el: panel, list: false });
  });

  it('gives way beside a list in order: the chat to 300 px, then In flight to 240 px, then the list to 320 px', () => {
    expect([PANE_MIN, FLIGHT_W, FLIGHT_NARROW, LIST_MIN, LIST_DEFAULT]).toEqual([300, 300, 240, 320, 380]);
    expect(css('./Inbox.css')).toMatch(/.ibx-pane{flex:1;min-width:300px;/);
    expect(css('./Inbox.css')).toContain('.ibx-list{width:380px;flex:0 1 auto;min-width:320px;');
    expect(css('./Agents.css')).toContain('.ag-list{display:flex;flex-direction:column;width:var(--list-user,380px);min-width:320px;max-width:420px}');
    const sheet = css('./InFlight.css');
    expect(sheet).toContain('.cards:has(>.panel>.views>.split:not(.on)>.split-pane.live>.view>.ibx-body>.ibx-list)>.flight{width:clamp(240px,calc(100% - var(--list-user,380px) - 318px),300px)}');
    expect(sheet).toContain('.cards:has(>.panel>.views>.split:not(.on)>.split-pane.live>.view>.ibx-body>.ibx-list:not(.ag-list))>.flight{width:clamp(240px,calc(100% - 698px),300px)}');
    expect(sheet + css('./Agents.css')).not.toContain('.flight-open .ibx-list');
  });

  it('is never a sheet over the chat: no fixed position, no scrim', () => {
    const sheet = css('./InFlight.css');
    expect(sheet).toContain('.flight{width:300px;flex:none;display:flex;flex-direction:column;margin:0 var(--inset) var(--inset) 0;');
    expect(sheet).not.toMatch(/flight-scrim|flight-over|position:fixed;top:51px/);
  });
});
