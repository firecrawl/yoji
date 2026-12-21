// @vitest-environment jsdom
// yoji Agent docks as a side panel: a column on the window's right that pushes the view over, so it never
// covers a composer. Its left edge resizes it (kept across launches, 320–640, 400 by default), a double-click widens it
// as far as dragging would and the next one puts the default back, and it grows from and back into the window's edge.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => localStorage.setItem('yoji.display', JSON.stringify({ agentW: 900 })));

let reduce = false;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(globalThis, { matchMedia: () => ({ matches: reduce, addEventListener: () => undefined, removeEventListener: () => undefined }) });
  Element.prototype.setPointerCapture ??= () => undefined;
  globalThis.PointerEvent ??= class extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  } as unknown as typeof PointerEvent;
});

const { AGENT_DEFAULT, AGENT_MAX, AGENT_MIN, AgentColumn, agentCursor, agentWidened, agentWidth, keepAgentWidth } = await import('./AgentColumn');
const { FLIGHT_CHAT_MIN, FLIGHT_NARROW, FLIGHT_W, PANE_MIN, flightRoom } = await import('./InFlight');
const { LIST_MIN } = await import('./ListRail');
const { getUI } = await import('./store');

const kept = () => (JSON.parse(localStorage.getItem('yoji.display') ?? '{}') as { agentW?: number | null }).agentW;
const css = readFileSync(resolve(__dirname, 'AgentPanel.css'), 'utf8');

describe('the docked column: widths', () => {
  it('keeps the panel between 320 and 640 px, 400 by default, and comes back at the width it was dragged to', () => {
    expect([AGENT_MIN, AGENT_DEFAULT, AGENT_MAX]).toEqual([320, 400, 640]);
    expect([agentWidth(null), agentWidth(100), agentWidth(455.4), agentWidth(2000), agentWidth(Number.NaN)]).toEqual([400, 320, 455, 640, 400]);
    expect(agentWidth(getUI().agentW)).toBe(640);
    keepAgentWidth(480);
    expect(kept()).toBe(480);
    keepAgentWidth(10);
    expect(kept()).toBe(320);
  });

  it('a double-click widens it as far as dragging would, and the next one puts the default back', () => {
    expect(agentWidened(null)).toBe(AGENT_MAX);
    expect(agentWidened(500)).toBe(AGENT_MAX);
    expect(agentWidened(AGENT_MAX)).toBeNull();
  });

  it('shows which ways the edge can still move', () => {
    expect([agentCursor(320), agentCursor(400), agentCursor(640)]).toEqual(['w-resize', 'col-resize', 'e-resize']);
  });

  it('is a card in the row: the kept width, giving way to 320 px, inset like the other cards, never floating over the view', () => {
    expect(css).toContain('.ya-col{position:relative;flex:0 1 var(--agent-user,400px);min-width:320px;max-width:640px;');
    expect(css).toMatch(/\.ya-col\{[^}]*margin:0 var\(--inset\) var\(--inset\) 0/);
    expect(css).not.toMatch(/\.ya-panel\{[^}]*position:fixed/);
    expect(css).toContain('.cards:has(>.ya-col):has(>.panel>.views>.split:not(.on)>.split-pane.live>.view>.ibx-body>.ibx-list)>.panel{min-width:min(622px,calc(100% - 336px))}');
  });
});

describe('the docked column: the window makes room for it', () => {
  // A window 1078 wide with the sidebar (236 with its gap and the card's border) and the agents list and chat (620).
  it('docked alone, asks for the view and the column at their floors, and grows the window no further', () => {
    // 1194 wide: 236 of sidebar, gaps and the view card's border, the agents list and chat at 620, the column at 338.
    expect(flightRoom(1194, 620, true, FLIGHT_CHAT_MIN, null, 338)).toEqual({ min: 236 + AGENT_MIN + 8 + LIST_MIN + PANE_MIN, want: 236 + AGENT_MIN + 8 + LIST_MIN + PANE_MIN });
    expect(flightRoom(1194, 620, false, FLIGHT_CHAT_MIN, null, 338)).toEqual({ min: 236 + 328 + FLIGHT_CHAT_MIN, want: 236 + 328 + FLIGHT_CHAT_MIN });
  });

  it('counts the column at its narrowest whatever it is dragged to, so the window grows only as far as the view needs', () => {
    expect(flightRoom(1500, 700, true, FLIGHT_CHAT_MIN, null, 648)).toEqual(flightRoom(1500 - 320, 700, true, FLIGHT_CHAT_MIN, null, 328));
  });

  it('adds In flight at its narrowest beside a list, as before', () => {
    const both = flightRoom(1442, 622, true, FLIGHT_CHAT_MIN, FLIGHT_NARROW, 328);
    expect(both.min).toBe(1442 - 622 - FLIGHT_NARROW - 328 + AGENT_MIN + 8 + FLIGHT_NARROW + LIST_MIN + PANE_MIN);
    expect(flightRoom(1138, 620, true, FLIGHT_CHAT_MIN, FLIGHT_W, 0)).toEqual(flightRoom(1138, 620, true));
  });
});

describe('the docked column on the page', () => {
  let root: Root | null = null;
  let win: HTMLElement;
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = '';
    reduce = false;
  });
  const render = (open: boolean) => act(() => root!.render(createElement(AgentColumn, { open }, createElement('aside', { className: 'ya-panel' }))));
  const mount = (open: boolean) => {
    win = document.body.appendChild(document.createElement('div'));
    win.className = 'win';
    root = createRoot(win.appendChild(document.createElement('div')));
    render(open);
  };
  const col = () => document.querySelector<HTMLElement>('.ya-col');
  // jsdom has no AnimationEvent, so React listens for the prefixed name; send both.
  const end = () => act(() => void ['animationend', 'webkitAnimationEnd'].forEach((t) => col()?.dispatchEvent(new Event(t, { bubbles: true }))));

  it('grows in with its panel held at its open width, then rests with its resize edge', () => {
    mount(true);
    expect(col()!.className).toBe('ya-col in');
    expect(col()!.style.getPropertyValue('--ya-w')).toBe('0px');
    expect(document.querySelector('.ya-grip')).toBeNull();
    expect(col()!.querySelector(':scope > aside.ya-panel')).not.toBeNull();
    end();
    expect(col()!.className.trim()).toBe('ya-col');
    expect(document.querySelector('.ya-grip')?.getAttribute('role')).toBe('separator');
  });

  it('closes by shrinking back into the edge, and only then leaves the page; reopening mid-way grows it again', () => {
    mount(true);
    end();
    render(false);
    expect(col()!.className).toBe('ya-col out');
    render(true);
    expect(col()!.className).toBe('ya-col in');
    end();
    render(false);
    end();
    expect(col()).toBeNull();
  });

  it('opens and closes at once under Reduce Motion', () => {
    reduce = true;
    mount(true);
    expect(col()!.className.trim()).toBe('ya-col');
    render(false);
    expect(col()).toBeNull();
  });

  it('dragging its edge resizes it live and keeps the width when you let go; a double-click widens it', () => {
    keepAgentWidth(null);
    mount(true);
    end();
    col()!.getBoundingClientRect = () => ({ left: 860, right: 1260, width: 400, top: 42, bottom: 792, height: 750, x: 860, y: 42, toJSON: () => ({}) }) as DOMRect;
    const grip = document.querySelector<HTMLElement>('.ya-grip')!;
    const ev = (type: string, x: number) => new PointerEvent(type, { bubbles: true, button: 0, clientX: x, pointerId: 1 });
    act(() => void grip.dispatchEvent(ev('pointerdown', 856)));
    act(() => void grip.dispatchEvent(ev('pointermove', 776)));
    expect(win.style.getPropertyValue('--agent-user')).toBe('480px');
    expect(getUI().agentW).toBeNull();
    act(() => void grip.dispatchEvent(ev('pointerup', 776)));
    expect(getUI().agentW).toBe(480);
    expect(kept()).toBe(480);
    act(() => void grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(getUI().agentW).toBe(AGENT_MAX);
    act(() => void grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(getUI().agentW).toBeNull();
  });
});
