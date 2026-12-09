import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FACE_COLORS } from './captains';
import { color, radius } from './tokens';

// The P2 visuals, pinned on Mac: one unread weight, one list section header, colours from the palette, one set of
// focus rings and one card radius. The phone app's own parity tests hold the phone half.

const root = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const files = (dir: string, ext: RegExp): string[] =>
  readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), ext) : ext.test(e.name) ? [join(dir, e.name)] : []));
const rules = files('src/renderer/src', /\.css$/).flatMap((f) =>
  [...read(f).replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [f, m[1]!.trim(), m[2]!] as const),
);
const rule = (selector: string) => rules.find(([, sel]) => sel === selector)?.[2] ?? '';
const decl = (body: string, prop: string) => new RegExp('(?:^|;)' + prop + ':([^;]+)').exec(body)?.[1];

describe('visual parity', () => {
  it('bolds an unread or waiting row title on Mac as on the phone (F8)', () => {
    expect(decl(rule('.ibx-row.unread .ibx-author'), 'font-weight')).toBe('600');
  });

  it('draws every list section header one way (F9)', () => {
    for (const sel of ['.ag-sec', '.ibx-sec']) {
      const body = rule(sel);
      expect([sel, decl(body, 'font-size'), decl(body, 'font-weight'), decl(body, 'text-transform'), decl(body, 'letter-spacing'), decl(body, 'color')]).toEqual([sel, '12px', '600', undefined, undefined, 'var(--text-3)']);
    }
  });

  it('takes colours from the palette instead of hex (F12)', () => {
    expect([color.phone.dark.onWarn, color.phone.light.onWarn]).toEqual([color.mac.dark['on-warn'], color.mac.light['on-warn']]);
    expect(FACE_COLORS[0]).toBe('#5AAB6B');
    expect(read('src/renderer/src/Captains.tsx')).not.toContain("'#5AAB6B'");
    expect(read('src/renderer/src/Documents.css')).not.toMatch(/#e5484d/i);
  });

  it('draws keyboard focus with the focus-ring tokens only (F13)', () => {
    const allowed = new Set(['none', 'var(--focus-ring)', 'var(--focus-ring-round)', 'var(--focus-ring-gap)']);
    const bad = rules
      .filter(([, sel, body]) => /:focus-visible/.test(sel) && decl(body, 'box-shadow') !== undefined && !allowed.has(decl(body, 'box-shadow')!))
      .map(([f, sel, body]) => f + ' ' + sel + ' ' + decl(body, 'box-shadow'));
    expect(bad).toEqual([]);
  });

  it('rounds cards and banners the same on both platforms (F14)', () => {
    expect(decl(rule('.ibx-row'), 'border-radius')).toBe(radius.mac.row + 'px');
    expect(decl(rule('.ag-banner'), 'border-radius')).toBe(radius.mac.row + 'px');
    expect(decl(rule('.cap-needs'), 'border-radius')).toBe(radius.mac.card + 'px');
    expect(radius.mac.card).toBe(radius.phone.card);
  });
});
