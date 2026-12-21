// @vitest-environment jsdom
// The Jump to latest pill on the Mac (JumpToLatest): it goes out on screen and inert, then leaves the DOM; shown again on
// the way out it turns around in the same element; however fast it flips it ends where the last flip sent it; and under
// Reduce Motion it only fades. Frames run by hand here, 16 ms apart.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { JumpToLatest } from './JumpToLatest';

let frames: FrameRequestCallback[] = [], clock = 0, reduce = false;
const frame = (n = 1) => act(() => {
  for (let i = 0; i < n; i++) {
    clock += 16;
    const due = frames;
    frames = [];
    for (const f of due) f(clock);
  }
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
let root: Root, host: HTMLElement;
beforeEach(() => {
  frames = [];
  clock = 0;
  reduce = false;
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  window.matchMedia = ((q: string) => ({ matches: reduce && q.includes('reduce') })) as unknown as typeof window.matchMedia;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = (held: number | null) => act(() => root.render(createElement(JumpToLatest, { held, onJump: () => undefined })));
const pill = () => host.querySelector<HTMLButtonElement>('.cap-jump');
const scale = () => Number(/scale\(([\d.]+)/.exec(pill()!.style.transform)?.[1] ?? 1);

describe('the Jump to latest pill', () => {
  it('rises in, then goes out on screen and inert before it leaves', () => {
    show(2);
    expect(pill()!.textContent).toBe('2 new · Jump to latest');
    expect(Number(pill()!.style.opacity)).toBe(0);
    expect(pill()!.style.transform).toBe('translateY(14px) scale(0.86)');
    frame(40);
    expect(frames).toHaveLength(0);
    expect([pill()!.style.opacity, pill()!.style.transform]).toEqual(['', '']);
    show(null);
    expect(pill()!.hasAttribute('inert')).toBe(true);
    expect(pill()!.textContent).toBe('2 new · Jump to latest');
    frame(6);
    expect(pill()).not.toBeNull();
    expect(scale()).toBeLessThan(1);
    frame(40);
    expect(pill()).toBeNull();
  });

  it('turns around in the same element when shown again on the way out', () => {
    show(0);
    frame(40);
    show(null);
    frame(5);
    const leaving = pill()!, was = scale();
    show(0);
    expect(pill()).toBe(leaving);
    expect(host.querySelectorAll('.cap-jump')).toHaveLength(1);
    expect(leaving.hasAttribute('inert')).toBe(false);
    frame();
    expect(Math.abs(scale() - was)).toBeLessThan(0.03);
    frame(40);
    expect(pill()).toBe(leaving);
    expect(leaving.style.transform).toBe('');
  });

  it('ends where the last flip sent it, however fast it flips', () => {
    for (const end of [0, null]) {
      for (const [held, n] of [[0, 2], [null, 1], [0, 3], [null, 2], [0, 1], [null, 4], [0, 2], [end, 0]] as const) {
        show(held);
        frame(n);
        expect(host.querySelectorAll('.cap-jump').length).toBeLessThanOrEqual(1);
      }
      frame(50);
      expect(frames).toHaveLength(0);
      expect(pill() !== null).toBe(end !== null);
      if (end !== null) expect([pill()!.style.opacity, pill()!.style.transform, pill()!.hasAttribute('inert')]).toEqual(['', '', false]);
    }
  });

  it('only fades under Reduce Motion', () => {
    reduce = true;
    show(0);
    frame(4);
    expect(Number(pill()!.style.opacity)).toBeGreaterThan(0);
    expect(Number(pill()!.style.opacity)).toBeLessThan(1);
    expect(pill()!.style.transform).toBe('');
    frame(10);
    expect(pill()!.style.opacity).toBe('');
    show(null);
    frame(10);
    expect(pill()).toBeNull();
  });
});
