import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The + on a Tasks group header (list and board) is a quiet icon button: a glyph about the size of the header's capital
// letters, nothing drawn at rest, a soft fill only while it is hovered or focused, and a hit area of at least 24px.

const read = (f: string): string => readFileSync(resolve(__dirname, f), 'utf8');
const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every declaration that a rule lists for exactly this selector, in source order. */
const decls = (sel: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [, sels, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!sels!.split(',').map((s) => s.trim()).includes(sel)) continue;
    for (const d of body!.split(';')) {
      const i = d.indexOf(':');
      if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    }
  }
  return out;
};
const px = (v: string | undefined): number => {
  expect(v, 'a px length').toMatch(/^\d+(\.\d+)?px$/);
  return parseFloat(v!);
};

const HEADERS = [
  { name: 'list group header', head: '.gh' },
  { name: 'board column header', head: '.col-h' },
];

describe.each(HEADERS)('the + on the $name', ({ head }) => {
  const add = decls(head + ' .add');

  it('keeps a hit area of at least 24px with nothing drawn at rest', () => {
    expect(px(add.width)).toBeGreaterThanOrEqual(24);
    expect(px(add.height)).toBeGreaterThanOrEqual(24);
    for (const p of ['background', 'background-color', 'border', 'box-shadow', 'outline']) expect(add[p], p).toBeUndefined();
    expect(add.opacity).toBe('0');
    expect(decls(head + ':hover .add').opacity).toBe('1');
    expect(decls(head + ' .add:focus-visible').opacity).toBe('1');
  });

  it('draws a glyph about the size of the header text', () => {
    const svg = decls(head + ' .add svg');
    const box = px(svg.width);
    expect(px(svg.height)).toBe(box);
    const icons = read('icons.tsx');
    const plus = /plus: \(\s*<svg \{\.\.\.W(\d+)\}>\s*<path d="M[\d.]+ ([\d.]+)v([\d.]+)/.exec(icons);
    expect(plus, 'the plus icon').not.toBeNull();
    const arm = (Number(plus![3]) / Number(plus![1])) * box;
    const size = px(decls(head)['font-size'] ?? '13px');
    const cap = size * 0.727;
    expect(arm).toBeLessThanOrEqual(cap);
    expect(arm).toBeGreaterThanOrEqual(cap * 0.75);
    expect(box).toBeLessThan(size);
  });

  it('shows a soft fill inside the hit area only on hover or focus', () => {
    const fill = decls(head + ' .add::before');
    expect(fill.background).toBe('var(--section)');
    expect(fill.opacity).toBe('0');
    expect(px(fill.inset)).toBeGreaterThan(0);
    expect(fill.border).toBeUndefined();
    expect(fill['box-shadow']).toBeUndefined();
    expect(decls(head + ' .add:hover::before').opacity).toBe('1');
    expect(decls(head + ' .add:focus-visible::before').opacity).toBe('1');
    expect(decls(head + ' .add:hover').background).toBeUndefined();
  });
});

describe('group header + buttons', () => {
  it('are the same button on the list and the board', () => {
    expect(read('TasksView.tsx')).toMatch(/<div className="gh"[\s\S]*?className="add"[\s\S]*?\{I\.plus\}/);
    expect(read('Board.tsx')).toMatch(/<div className="col-h">[\s\S]*?className="add"[\s\S]*?\{I\.plus\}/);
    expect(decls('.gh .add')).toMatchObject({ width: decls('.col-h .add').width, height: decls('.col-h .add').height });
  });
});
