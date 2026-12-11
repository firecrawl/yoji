import { describe, expect, it } from 'vitest';
import { gap, IDLE, leaving, NEAR, nearest, stepDrag, type DragState, type DragStep } from './fileDrag';

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
const composer = { key: 'composer', box: box(100, 400, 500, 460) };
const reply = { key: 'reply', box: box(120, 300, 480, 340) };
const thread = { key: 'thread', box: box(100, 200, 500, 360) };

describe('the drop target under or near the pointer', () => {
  it('measures 0 inside a box and the straight-line distance outside it', () => {
    expect(gap(300, 430, composer.box)).toBe(0);
    expect(gap(300, 380, composer.box)).toBe(20);
    expect(gap(70, 360, composer.box)).toBe(50);
  });

  it('takes a target the pointer is over or within NEAR of, and nothing further away', () => {
    expect(NEAR).toBeGreaterThanOrEqual(24);
    expect(NEAR).toBeLessThanOrEqual(40);
    expect(nearest(300, 430, [composer])).toBe('composer');
    expect(nearest(300, 400 - 24, [composer])).toBe('composer');
    expect(nearest(500 + NEAR, 430, [composer])).toBe('composer');
    expect(nearest(300, 400 - NEAR - 1, [composer])).toBeNull();
    expect(nearest(10, 10, [composer])).toBeNull();
    expect(nearest(300, 430, [])).toBeNull();
  });

  it('prefers the nearest target, and the smaller one when the pointer is inside both', () => {
    expect(nearest(300, 380, [composer, reply])).toBe('composer');
    expect(nearest(300, 350, [composer, reply])).toBe('reply');
    expect(nearest(300, 320, [thread, reply])).toBe('reply');
    expect(nearest(300, 220, [thread, reply])).toBe('thread');
  });
});

describe('the drag state', () => {
  const run = (...steps: DragStep<string>[]) => steps.reduce<DragState<string>>((s, e) => stepDrag(s, e), IDLE);

  it('starts with nothing highlighted, and a drag far from every target highlights nothing', () => {
    expect(IDLE.on).toBeNull();
    expect(run({ kind: 'enter' }, { kind: 'over', on: null }).on).toBeNull();
  });

  it('highlights the target the pointer reaches, and drops it once the pointer moves away', () => {
    expect(run({ kind: 'enter' }, { kind: 'over', on: 'composer' }).on).toBe('composer');
    expect(run({ kind: 'enter' }, { kind: 'over', on: 'composer' }, { kind: 'over', on: null }).on).toBeNull();
  });

  it('keeps the highlight while the pointer crosses the composer\'s children (enter fires before the matching leave)', () => {
    const s = run({ kind: 'enter' }, { kind: 'over', on: 'composer' }, { kind: 'enter' }, { kind: 'leave' }, { kind: 'over', on: 'composer' }, { kind: 'enter' }, { kind: 'leave' });
    expect(s).toEqual({ depth: 1, on: 'composer' });
  });

  it('marks the drag as leaving once every dragenter is matched, and clears at once on a drop and on Esc', () => {
    const held = [{ kind: 'enter' }, { kind: 'enter' }, { kind: 'over', on: 'composer' }] as const;
    expect(leaving(run(...held, { kind: 'leave' }))).toBe(false);
    expect(run(...held, { kind: 'leave' }, { kind: 'leave' })).toEqual({ depth: 0, on: 'composer' });
    expect(leaving(run(...held, { kind: 'leave' }, { kind: 'leave' }))).toBe(true);
    expect(run(...held, { kind: 'drop' })).toEqual(IDLE);
    expect(run(...held, { kind: 'cancel' })).toEqual(IDLE);
    expect(leaving(IDLE)).toBe(false);
  });

  it('comes back from leaving on the next dragenter or dragover, so a stray dragleave never clears the highlight', () => {
    const stray = run({ kind: 'enter' }, { kind: 'over', on: 'composer' }, { kind: 'leave' });
    expect(leaving(stray)).toBe(true);
    expect(stepDrag(stray, { kind: 'enter' })).toEqual({ depth: 1, on: 'composer' });
    expect(stepDrag(stray, { kind: 'over', on: 'composer' })).toEqual({ depth: 1, on: 'composer' });
  });

  it('treats a dragover with no dragenter seen as a drag in the window', () => {
    expect(run({ kind: 'over', on: 'composer' })).toEqual({ depth: 1, on: 'composer' });
    expect(leaving(run({ kind: 'over', on: 'composer' }, { kind: 'leave' }))).toBe(true);
  });
});
