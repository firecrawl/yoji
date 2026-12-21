import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./integrationsData', () => ({}));
vi.mock('./agentsUi', () => ({}));
vi.mock('./Captains', () => ({}));
const { FLIGHT_NARROW, FLIGHT_W, flightRoom, flightView } = await import('./InFlight');
const { AGENT_DEFAULT, AGENT_MIN } = await import('./AgentColumn');
const { TASK_MIN, TASK_STACK } = await import('./taskLayout');

const css = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const page = css('./TaskPage.css'), flight = css('./InFlight.css'), agent = css('./AgentPanel.css');

/** The value a rule in `sheet` gives `prop`, with 100% as `whole` px: the stylesheet's own min(), clamp() and calc(). */
function value(sheet: string, selector: string, prop: string, whole: number): number {
  const rule = sheet.split('\n').find((line) => line.trim().startsWith(selector + '{'));
  const raw = rule?.match(new RegExp(`[{;]${prop}:([^;}]+)`))?.[1];
  if (!raw) throw new Error(`no ${prop} for ${selector}`);
  const js = raw.replace(/100%/g, String(whole)).replace(/px/g, '').replace(/calc\(/g, '(').replace(/clamp\(/g, 'clamp(').replace(/\bmin\(/g, 'Math.min(');
  return new Function('clamp', `return ${js}`)((lo: number, v: number, hi: number) => Math.min(Math.max(lo, v), hi)) as number;
}

const STACK = Number(flight.match(/@container frame \(width < (\d+)px\)/)?.[1]);
const TP = '.cards:has(>.ya-col):has(>.panel>.views>.split:not(.on)>.split-pane.live>.view.tp)';

/**
 * The cards beside a task page with In flight and yoji Agent both docked, in a .cards row `width` px wide, laid out the
 * way the browser does with these rules: In flight's width from its clamp, the panel at least its min-width, and yoji
 * Agent (flex-shrink from its 400 px, never under 320) taking what's left; or, under the frame container's line, In
 * flight on top of yoji Agent in one 328 px column (each card 320 px and its 8 px margin).
 */
function cards(width: number): { page: number; flight: number; agent: number; stacked: boolean } {
  if (width < STACK) return { page: width - 8 - 328, flight: 320, agent: 320, stacked: true };
  const f = value(flight, TP + '>.flight', 'width', width);
  const min = value(agent, '.cards:has(>.ya-col):has(>.flight):has(>.panel>.views>.split:not(.on)>.split-pane.live>.view.tp)>.panel', 'min-width', width);
  const a = Math.min(AGENT_DEFAULT, Math.max(AGENT_MIN, width - 24 - f - min));
  return { page: width - 24 - f - a, flight: f, agent: a, stacked: false };
}

describe('task page: Properties fold below TASK_STACK, measured on the page itself', () => {
  it('derives the line from the side-by-side layout: two 40 px paddings, a 400 px body, the 64 px gap, the 248 px column', () => {
    expect(page).toContain('.tp-wrap{display:flex;gap:64px;max-width:1120px;margin:0 auto;padding:60px 40px 96px}');
    expect(page).toMatch(/\.tp-side\{width:248px;/);
    expect(TASK_STACK).toBe(40 + 400 + 64 + 248);
    expect(TASK_STACK).toBe(752);
  });

  it('queries the page container, not the window, and folds Properties into chips above the title there', () => {
    expect(page).toContain('.view.tp{container:task/inline-size}');
    expect(page).toContain(`@container task (width < ${TASK_STACK}px){`);
    expect(page).not.toMatch(/@media \(max-width:\d+px\)\{\s*\.tp-wrap/);
    const fold = page.slice(page.indexOf('@container task'), page.indexOf('}\n}', page.indexOf('@container task')));
    expect(fold).toContain('.tp-wrap{flex-direction:column;');
    expect(fold).toContain('.tp-side{order:-1;position:static;width:auto;flex-direction:row;flex-wrap:wrap;');
    expect(fold).toContain('.tp-lab,.tp-side>.tp-prop.static{display:none}');
  });

  it('breaks a subtask title only between words, and drops its date under it where the list is narrow', () => {
    expect(page).toContain('.tp-sub .subtask-text,.tp-sub>.subtask-field{overflow-wrap:break-word}');
    expect(page).toContain('@container tp-subs (width < 360px){');
    expect(page).toContain('.tp-sub>.subtask-text,.tp-sub>.subtask-field{flex:1 0 calc(100% - 30px)}');
  });
});

describe('task page beside In flight and yoji Agent: the panels give way first', () => {
  it('keeps TASK_MIN in its folded layout: 24 px paddings around a 472 px body, plus the 2 px border in CSS', () => {
    expect(TASK_MIN).toBe(24 + 472 + 24);
    expect(agent).toContain(`${TP}>.panel{min-width:min(${TASK_MIN + 2}px,calc(100% - 336px))}`);
    expect(STACK).toBe(TASK_MIN + 2 + FLIGHT_NARROW + AGENT_MIN + 3 * 8);
  });

  it('narrows yoji Agent to 320 px first, then In flight to 240 px, then stacks them, and the page goes under TASK_MIN last', () => {
    const wide = cards(1400);
    expect(wide).toEqual({ page: 1400 - 24 - FLIGHT_W - AGENT_DEFAULT, flight: FLIGHT_W, agent: AGENT_DEFAULT, stacked: false });

    const agentGives = cards(1200);
    expect(agentGives.flight).toBe(FLIGHT_W);
    expect(agentGives.agent).toBeGreaterThan(AGENT_MIN);
    expect(agentGives.agent).toBeLessThan(AGENT_DEFAULT);
    expect(agentGives.page).toBe(TASK_MIN + 2);

    const flightGives = cards(1130);
    expect(flightGives.agent).toBe(AGENT_MIN);
    expect(flightGives.flight).toBeGreaterThan(FLIGHT_NARROW);
    expect(flightGives.flight).toBeLessThan(FLIGHT_W);
    expect(flightGives.page).toBe(TASK_MIN + 2);

    expect(cards(STACK)).toEqual({ page: TASK_MIN + 2, flight: FLIGHT_NARROW, agent: AGENT_MIN, stacked: false });

    const stacked = cards(STACK - 1);
    expect(stacked.stacked).toBe(true);
    expect(stacked.page).toBeGreaterThan(TASK_MIN + 2);

    expect(cards(TASK_MIN + 2 + 336).page).toBe(TASK_MIN + 2);
    expect(cards(800).page).toBeLessThan(TASK_MIN);
  });

  it('never lets the page drop below TASK_MIN while the row can hold it beside both panels at their floors', () => {
    for (let w = TASK_MIN + 2 + 336; w <= 1600; w += 2) {
      const c = cards(w);
      expect(c.page).toBeGreaterThanOrEqual(TASK_MIN + 2);
      expect(c.agent).toBeGreaterThanOrEqual(AGENT_MIN);
      expect(c.flight).toBeGreaterThanOrEqual(FLIGHT_NARROW);
      if (c.agent > AGENT_MIN) expect(c.flight).toBe(FLIGHT_W);
    }
  });

  it('stacks In flight on yoji Agent in one column instead of laying it over the page', () => {
    const stack = flight.slice(flight.indexOf('@container frame'), flight.indexOf('\n}\n', flight.indexOf('@container frame')));
    expect(flight).toContain('.frame{container:frame/inline-size}');
    expect(stack).toContain('{display:grid;grid-template-columns:minmax(0,1fr) 328px;grid-template-rows:fit-content(45%) minmax(0,1fr)}');
    expect(stack).toContain('>.panel{grid-row:1/3;min-width:0}');
    expect(stack).not.toMatch(/position:(fixed|absolute)/);
  });

  it('asks the window for TASK_MIN beside a task page, and still 420 px beside any other view', () => {
    const task = { tagName: 'SECTION' };
    const el = (found: Record<string, unknown>) => ({ querySelector: (s: string) => found[s] ?? null }) as unknown as HTMLElement;
    expect(flightView(el({ '.split-pane.live > .view.tp': task, '.split-pane.live > .view': task }))).toEqual({ el: task, list: false, floor: TASK_MIN });
    expect(flightView(el({ '.split-pane.live > .view': 'view' }))).toEqual({ el: 'view', list: false });
    expect(flightRoom(1400, 600, false, TASK_MIN).min - flightRoom(1400, 600, false).min).toBe(TASK_MIN - 420);
  });
});
