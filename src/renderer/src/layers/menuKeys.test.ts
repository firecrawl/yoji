import { describe, expect, it } from 'vitest';
import { comboOf, itemFor, stepIndex } from './menuKeys';

const press = (key: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

describe('a key press as a menu hint', () => {
  it('writes letters as their capital, with ⇧ when Shift is held', () => {
    expect(comboOf(press('s'))).toBe('S');
    expect(comboOf(press('D', { shiftKey: true }))).toBe('⇧D');
    expect(comboOf(press('P', { shiftKey: true }))).toBe('⇧P');
  });

  it('writes Command or Ctrl as ⌘ and Backspace or Delete as ⌫', () => {
    expect(comboOf(press('Backspace', { metaKey: true }))).toBe('⌘⌫');
    expect(comboOf(press('Delete', { ctrlKey: true }))).toBe('⌘⌫');
    expect(comboOf(press('.', { metaKey: true }))).toBe('⌘.');
  });

  it('names no hint for Option chords, arrows, Space or Escape', () => {
    for (const p of [press('s', { altKey: true }), press('ArrowDown'), press(' '), press('Escape')]) expect(comboOf(p)).toBeNull();
  });
});

describe('the item a press picks', () => {
  const items = [{ keys: ['S'] }, { keys: ['P'] }, { keys: ['⇧', 'D'] }, { keys: ['⇧', 'P'] }, {}, { keys: ['S', 'D'] }, { keys: ['⌘', '⌫'] }];

  it('matches the whole hint, so P and ⇧P are different items', () => {
    expect(itemFor(items, 'P')).toBe(1);
    expect(itemFor(items, '⇧P')).toBe(3);
    expect(itemFor(items, '⇧D')).toBe(2);
    expect(itemFor(items, '⌘⌫')).toBe(6);
  });

  it('never fires a two-key hint on its first key alone, and skips items with no hint', () => {
    expect(itemFor(items, 'S')).toBe(0);
    expect(itemFor(items, 'D')).toBe(-1);
    expect(itemFor(items, null)).toBe(-1);
  });
});

describe('arrowing through the items', () => {
  it('wraps at both ends', () => {
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
  });

  it('starts at the first item going down and the last going up', () => {
    expect(stepIndex(-1, 1, 4)).toBe(0);
    expect(stepIndex(-1, -1, 4)).toBe(3);
    expect(stepIndex(0, 1, 0)).toBe(-1);
  });
});
