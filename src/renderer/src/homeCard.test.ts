// @vitest-environment jsdom
// Home's hover cards: they stay inside the window, open on In flight's delay or at once from the keyboard, hold while
// the pointer moves onto them, and close on Escape, giving the focus back to their trigger.
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_MARGIN, placeCard } from './cardPlace';

vi.mock('./data', () => ({ ...Object.fromEntries(['projectAct', 'pushUndo', 'pushUndoStep', 'run', 'undo', 'getConn', 'useConn', 'getClient', 'subscribeModel', 'errorText', 'uploadImage', 'useAgentConn', 'getAgentConn', 'tagAct'].map((k) => [k, vi.fn()])), act: vi.fn(), actMany: vi.fn(), actBatch: vi.fn(), getModel: vi.fn(), useModel: vi.fn() }));

const { useHomeCards } = await import('./HomeCard');
const { CARD_GRACE, TIP_DELAY } = await import('./InFlight');

const view = { w: 1200, h: 800 };
const card = { w: 320, h: 240 };

describe('where a card goes', () => {
  it('sits centred under its trigger when there is room', () => {
    expect(placeCard({ left: 500, top: 100, right: 600, bottom: 120 }, card, view)).toEqual({ left: 390, top: 126, above: false });
  });

  it('opens above a trigger near the bottom of the window', () => {
    expect(placeCard({ left: 500, top: 700, right: 600, bottom: 720 }, card, view)).toEqual({ left: 390, top: 454, above: true });
  });

  it('keeps the margin at the left and right edges', () => {
    expect(placeCard({ left: 0, top: 100, right: 40, bottom: 120 }, card, view).left).toBe(CARD_MARGIN);
    expect(placeCard({ left: 1180, top: 100, right: 1200, bottom: 120 }, card, view).left).toBe(view.w - CARD_MARGIN - card.w);
  });

  it('stays inside a window too short for it either way, on the side with more room', () => {
    const short = { w: 1200, h: 300 };
    const low = placeCard({ left: 500, top: 200, right: 600, bottom: 220 }, card, short);
    expect(low.above).toBe(true);
    expect(low.top).toBeGreaterThanOrEqual(CARD_MARGIN);
    expect(low.top + card.h).toBeLessThanOrEqual(short.h - CARD_MARGIN);
    const high = placeCard({ left: 500, top: 40, right: 600, bottom: 60 }, card, short);
    expect(high.above).toBe(false);
    expect(high.top + card.h).toBeLessThanOrEqual(short.h - CARD_MARGIN);
  });

  it('never leaves the window, wherever the trigger is', () => {
    for (let x = -50; x <= 1250; x += 50) {
      for (let y = -20; y <= 820; y += 40) {
        const p = placeCard({ left: x, top: y, right: x + 30, bottom: y + 20 }, card, view);
        expect(p.left).toBeGreaterThanOrEqual(CARD_MARGIN);
        expect(p.left + card.w).toBeLessThanOrEqual(view.w - CARD_MARGIN);
        expect(p.top).toBeGreaterThanOrEqual(CARD_MARGIN);
        expect(p.top + card.h).toBeLessThanOrEqual(view.h - CARD_MARGIN);
      }
    }
  });
});

describe('a Home hover card', () => {
  let host: HTMLDivElement, root: Root;
  const picked = vi.fn();

  function Harness() {
    const cards = useHomeCards();
    return createElement(
      'div',
      null,
      ['scope', 'started'].map((k) =>
        createElement(
          Fragment,
          { key: k },
          createElement('button', { type: 'button', id: k, ...cards.trigger(k) }, k),
          cards.card(k, k, () => createElement('button', { type: 'button', className: 'row', onClick: () => { cards.close(); picked(k); } }, `${k} task`)),
        ),
      ),
    );
  }

  const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
  const hover = (el: Element, type: 'mouseover' | 'mouseout', to?: Element) => act(() => void el.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget: to ?? null })));

  beforeAll(() => vi.useFakeTimers());
  afterAll(() => vi.useRealTimers());
  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root.render(createElement(Harness)));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete document.documentElement.dataset.input;
    picked.mockReset();
  });

  it('opens after the delay, not before, and moves at once to the next trigger', () => {
    document.documentElement.dataset.input = 'pointer';
    hover($('#scope')!, 'mouseover');
    act(() => vi.advanceTimersByTime(TIP_DELAY - 10));
    expect($('[role=dialog]')).toBeNull();
    act(() => vi.advanceTimersByTime(20));
    expect($('[role=dialog]')?.getAttribute('aria-label')).toBe('scope');
    expect($('#scope')?.getAttribute('aria-expanded')).toBe('true');
    hover($('#scope')!, 'mouseout', $('#started')!);
    hover($('#started')!, 'mouseover', $('#scope')!);
    expect($('[role=dialog]')?.getAttribute('aria-label')).toBe('started');
  });

  it('holds while the pointer moves onto it, so a row can be clicked, and the click closes it', () => {
    document.documentElement.dataset.input = 'pointer';
    hover($('#scope')!, 'mouseover');
    act(() => vi.advanceTimersByTime(TIP_DELAY));
    const dialog = $('[role=dialog]')!;
    hover($('#scope')!, 'mouseout', dialog);
    hover(dialog, 'mouseover', $('#scope')!);
    act(() => vi.advanceTimersByTime(CARD_GRACE * 3));
    expect($('[role=dialog]')).not.toBeNull();
    act(() => $('.row')!.click());
    expect(picked).toHaveBeenCalledWith('scope');
    expect($('[role=dialog]')).toBeNull();
  });

  it('closes a moment after the pointer leaves both', () => {
    document.documentElement.dataset.input = 'pointer';
    hover($('#scope')!, 'mouseover');
    act(() => vi.advanceTimersByTime(TIP_DELAY));
    hover($('#scope')!, 'mouseout', document.body);
    act(() => vi.advanceTimersByTime(CARD_GRACE - 10));
    expect($('[role=dialog]')).not.toBeNull();
    act(() => vi.advanceTimersByTime(20));
    expect($('[role=dialog]')).toBeNull();
  });

  it('opens at once on keyboard focus, sits next in the tab order, and gives the focus back on Escape', () => {
    document.documentElement.dataset.input = 'key';
    act(() => $('#started')!.focus());
    const dialog = $('[role=dialog]')!;
    expect(dialog.getAttribute('aria-label')).toBe('started');
    expect($('#started')!.nextElementSibling).toBe(dialog);
    expect($('#started')!.getAttribute('aria-controls')).toBe(dialog.id);
    act(() => $('.row')!.focus());
    expect($('[role=dialog]')).not.toBeNull();
    act(() => void $('.row')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect($('[role=dialog]')).toBeNull();
    expect(document.activeElement).toBe($('#started'));
  });

  it('does not open from a click’s focus', () => {
    document.documentElement.dataset.input = 'pointer';
    act(() => $('#scope')!.focus());
    expect($('[role=dialog]')).toBeNull();
  });
});
