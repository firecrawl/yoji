import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// A checklist box sits on its text's first line with its centre on the middle of the x-height, so it
// lines up with lowercase text and the strike-through. CSS `vertical-align: middle` is defined
// as exactly that point (baseline + half the x-height), so the box rides in a line box of the text's own font and line
// height instead of a fixed-height flex label. The phone app's own parity tests hold the phone half.

const root = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8').replace(/\/\*[^]*?\*\//g, '');
const rules = (css: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1]!.trim(), m[2]!] as const);
const decls = (body: string) => Object.fromEntries(body.split(';').filter((d) => d.includes(':')).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));

describe('checklist boxes on the Mac', () => {
  const all = rules(read('src/renderer/src/Documents.css'));
  const rule = (selector: string) => decls(all.find(([sel]) => sel === '.docs-prose ' + selector)?.[1] ?? '');

  it("centre on the first line's x-height", () => {
    const label = rule('ul[data-type=taskList] li>label');
    expect(label).not.toHaveProperty('height');
    expect(label).not.toHaveProperty('display');
    const box = rule('ul[data-type=taskList] li>label input');
    expect([box.display, box['vertical-align']]).toEqual(['inline-block', 'middle']);
    const li = rule('ul[data-type=taskList] li');
    expect([li.display, li['align-items']]).toEqual(['flex', 'flex-start']);
  });

  it('keep the text level with the box (no list-item spacing above it)', () => {
    expect(all.some(([sel, b]) => sel === '.docs-prose li>*+*' && /margin-top/.test(b))).toBe(true);
    expect(rule('ul[data-type=taskList] li>div')['margin-top']).toBe('0');
  });
});
