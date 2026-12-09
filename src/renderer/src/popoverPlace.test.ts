import { describe, expect, it } from 'vitest';
import { lineAt, placePopover, POP_GAP, POP_MARGIN } from './popoverPlace';

const view = { width: 1280, height: 820 }, card = { width: 300, height: 34 };

describe('placing a popover beside its line', () => {
  it('hangs under the line, starting at its left edge', () => {
    expect(placePopover({ left: 400, top: 300, bottom: 319 }, card, view)).toEqual({ left: 400, top: 319 + POP_GAP, above: false });
  });

  it('goes above the line near the bottom of the window instead of covering it', () => {
    const line = { left: 400, top: 780, bottom: 799 };
    const at = placePopover(line, card, view);
    expect(at.above).toBe(true);
    expect(at.top + card.height).toBe(line.top - POP_GAP);
  });

  it('flips a tall menu above the caret when more room is there, and stays inside the window', () => {
    const menu = { width: 240, height: 360 };
    const at = placePopover({ left: 461, top: 768, bottom: 787 }, menu, view);
    expect(at.above).toBe(true);
    expect(at.top + menu.height).toBeLessThanOrEqual(768 - POP_GAP);
    const tight = placePopover({ left: 461, top: 200, bottom: 219 }, menu, { width: 1280, height: 420 });
    expect(tight.top).toBeGreaterThanOrEqual(POP_MARGIN);
    expect(tight.top + menu.height).toBeLessThanOrEqual(420 - POP_MARGIN);
  });

  it('keeps clear of the right edge', () => {
    expect(placePopover({ left: 1200, top: 300, bottom: 319 }, card, view).left).toBe(view.width - POP_MARGIN - card.width);
    expect(placePopover({ left: -20, top: 300, bottom: 319 }, card, view).left).toBe(POP_MARGIN);
  });
});

describe('the line of a wrapped link', () => {
  const lines = [{ top: 251, bottom: 270 }, { top: 275, bottom: 294 }];

  it('is the one under the pointer, the nearest one between lines, and the first with no pointer', () => {
    expect(lineAt(lines, 280)).toBe(lines[1]);
    expect(lineAt(lines, 260)).toBe(lines[0]);
    expect(lineAt(lines, 273)).toBe(lines[1]);
    expect(lineAt(lines)).toBe(lines[0]);
    expect(lineAt([], 10)).toBeUndefined();
  });
});
