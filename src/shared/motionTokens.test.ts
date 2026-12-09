import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DUR, EASE, SLIDE_CSS, SLIDE_MS } from './motion';

// One duration and easing scale for both apps. The Mac reads it as CSS custom properties, the phone as
// shared/motion.ts constants (checked by the phone app's own parity tests), and neither should grow a one-off length again.

const root = resolve(__dirname, '../..');
const renderer = resolve(root, 'src/renderer/src');
const styles = readFileSync(join(renderer, 'styles.css'), 'utf8');
const rootVars = Object.fromEntries([...styles.slice(0, styles.indexOf('\n}')).matchAll(/--([\w-]+):([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
const bezier = (v: string): number[] => (v.match(/cubic-bezier\(([^)]*)\)/)?.[1] ?? '').split(',').map(Number);

/** Every transition and animation declaration in the Mac's CSS, with where it is. */
const declarations = [...readdirSync(renderer), ...readdirSync(join(renderer, 'cards')).map((f) => join('cards', f))]
  .filter((f) => f.endsWith('.css'))
  .flatMap((f) =>
    readFileSync(join(renderer, f), 'utf8')
      .split('\n')
      .flatMap((line, i) => [...line.matchAll(/\b((?:transition|animation)(?:-duration|-delay|-timing-function)?)\s*:\s*([^;}]*)/g)].map((m) => ({ at: f + ':' + (i + 1), line, prop: m[1]!, value: m[2]!.trim() }))),
  );
/** Loops keep their own periods and curves, their keyframes' too, and the card morph's rules are reworked on their own. */
const loops = new Set(declarations.filter((d) => /infinite/.test(d.value)).flatMap((d) => d.value.split(',').map((a) => a.trim().split(/\s+/)[0]!)));
const scaled = declarations.filter((d) => !/infinite/.test(d.value) && !loops.has(d.line.match(/^@keyframes ([\w-]+)/)?.[1] ?? '') && !(d.prop === 'animation-duration' && /prefers-reduced-motion/.test(d.line)) && !d.line.includes('.cap-card'));

describe('motion scale', () => {
  it('has one small scale, and the slide is its standard curve at the slow length', () => {
    expect(Object.values(DUR)).toEqual([...Object.values(DUR)].sort((a, b) => a - b));
    expect(SLIDE_MS).toBe(DUR.slow);
    expect(SLIDE_CSS).toBe('cubic-bezier(' + EASE.standard.join(',') + ')');
  });

  it('gives the Mac the same lengths and curves as custom properties', () => {
    for (const [k, ms] of Object.entries(DUR)) expect(rootVars['dur-' + k], k).toBe(ms + 'ms');
    for (const [k, e] of Object.entries(EASE)) expect(bezier(rootVars['ease-' + k] ?? ''), k).toEqual([...e]);
  });

  it('times every Mac transition and animation from the scale', () => {
    const literal = scaled.flatMap((d) => (d.value.replace(/var\([^()]*(\([^()]*\))?[^()]*\)/g, '').match(/(?<![\w-])\d*\.?\d+m?s\b/g) ?? []).filter((t) => !/^0m?s$/.test(t)).map((t) => d.at + ' ' + t));
    expect(literal).toEqual([]);
  });

  it('curves every Mac transition and animation from the scale (linear only for fades with Reduce Motion and progress)', () => {
    const curves = scaled.flatMap((d) => (d.value.match(/cubic-bezier\([^)]*\)|\b(?:ease-in-out|ease-in|ease-out|ease)\b(?![\w-])|var\(--ease-(?!standard|enter|exit)[\w-]*\)/g) ?? []).map((c) => d.at + ' ' + c));
    expect(curves).toEqual([]);
  });
});
