import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cssToRgb } from './color';
import { badge, color, type } from './tokens';

// The pink accent's roles, pinned for both apps: solid pink that carries text or a glyph is acc-fill
// (#E44DE4) with white on-acc text, pink text is acc-ink, and every count badge has one shape and weight.

const root = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const files = (dir: string, ext: RegExp): string[] =>
  readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === 'node_modules' ? [] : files(join(dir, e.name), ext)) : ext.test(e.name) ? [join(dir, e.name)] : [],
  );

/** Every CSS rule in the Mac renderer as [file, selector, body]. */
const rules = files('src/renderer/src', /\.css$/).flatMap((f) =>
  [...read(f).replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [f, m[1]!.trim(), m[2]!] as const),
);
const ruleFor = (selector: string, nth = 0) => rules.filter(([, sel]) => sel === selector)[nth]?.[2] ?? '';

function luminance(css: string): number {
  const [r, g, b] = cssToRgb(css).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe('the pink accent', () => {
  it('is white on #E44DE4 wherever it fills, on both platforms in both themes (F1, F2)', () => {
    const mac = { dark: color.mac.dark, light: { ...color.mac.dark, ...color.mac.light } };
    for (const scheme of ['dark', 'light'] as const) {
      const m = mac[scheme], p = color.phone[scheme];
      expect([scheme, m['acc-fill'], m['on-acc'], p.accFill, p.onAcc]).toEqual([scheme, '#E44DE4', '#FFFFFF', '#E44DE4', '#FFFFFF']);
      expect(contrast(m['on-acc'], m['acc-fill'])).toBeGreaterThanOrEqual(3);
    }
    expect(mac.light.acc).toBe(color.phone.light.acc);
    expect(mac.light['acc-ink']).toBe(color.phone.light.accInk);
  });

  it('fills with acc-fill and white text on Mac, never acc with text on it (F1)', () => {
    const bad = rules.filter(([, , body]) => {
      const fill = /(?:^|;)\s*(?:background(?:-color)?:var\(--acc\)|--c:var\(--acc\))/.test(body);
      const onAcc = /(?:^|;)\s*color:var\(--on-acc\)/.test(body);
      const accFill = /var\(--acc-fill\)/.test(body);
      return (fill && /(?:^|;)\s*color:/.test(body)) || (onAcc && !accFill && !/filter:/.test(body)) || (accFill && /(?:^|;)\s*color:(?:#fff|white)/i.test(body));
    });
    expect(bad.map(([f, sel]) => f + ' ' + sel)).toEqual([]);
    for (const sel of ['.ni .n.unread', '.btn.pri', '.dh.today .num', '.btn .badge', '.ag-badge.need', '.ag-bang', '.ya-btn.acc', '.ya-mic.acc', '.mv-day.today .mv-num'])
      expect([sel, /background:var\(--acc-fill\)/.test(ruleFor(sel)) && /color:var\(--on-acc\)/.test(ruleFor(sel))]).toEqual([sel, true]);
    expect(ruleFor('.chk')).toContain('--c:var(--acc-fill)');
  });

  it('draws a white tick on a checked pink box everywhere (F5)', () => {
    const docs = ruleFor('.docs-prose ul[data-type=taskList] li>label input:checked');
    expect(docs).toContain('var(--acc-fill)');
    expect(docs).toContain("stroke='%23ffffff'");
    expect(ruleFor('.cb.on::after')).toMatch(/border-left:1\.5px solid #fff/);
    expect(ruleFor('.qsub.on .qsub-check')).toMatch(/background:var\(--acc-fill\).*color:var\(--on-acc\)/);
    for (const [f, src] of files('src/renderer/src', /\.(css|tsx)$/).map((f) => [f, read(f)] as const)) expect([f, /261526/.test(src)]).toEqual([f, false]);
  });

  it('gives every count badge one round shape, size and weight (F4)', () => {
    const want = { height: badge.mac.height + 'px', radius: badge.mac.height / 2 + 'px', font: badge.mac.weight + ' ' + badge.mac.size + 'px' };
    for (const [sel, nth] of [['.ni .n.unread', 0], ['.ni .n.unread', 1], ['.cap-face .ag-badge.need', 0], ['.btn .badge', 0]] as const) {
      const body = ruleFor(sel, nth);
      const got = {
        height: /(?:^|;)height:([\d.]+px)/.exec(body)?.[1],
        radius: /border-radius:([\d.]+px)/.exec(body)?.[1],
        font: /font:(\d+ [\d.]+px)/.exec(body)?.[1] ?? (/font-weight:(\d+)/.exec(body)?.[1] + ' ' + /font-size:([\d.]+px)/.exec(body)?.[1]),
      };
      expect([sel, nth, got]).toEqual([sel, nth, want]);
      expect([sel, nth, body.includes('tabular-nums') || ruleFor(sel).includes('tabular-nums')]).toEqual([sel, nth, true]);
    }
    expect(type.phone.faceBadge).toMatchObject({ size: badge.phone.size, weight: badge.phone.weight });
    expect(ruleFor('.ag-badge')).toMatch(/font:650 /);
    expect(ruleFor('.ag-bang')).toMatch(/font:650 /);
  });

  it('is acc-ink when it is text, so it reads on light backgrounds (F3)', () => {
    expect(rules.filter(([, , body]) => /(?:^|;)\s*color:var\(--acc\)/.test(body)).map(([f, sel]) => f + ' ' + sel)).toEqual([]);
    expect(contrast(color.phone.light.accInk, color.phone.light.bg)).toBeGreaterThanOrEqual(4.4);
  });
});
