import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allowedLeftEdge, cssLeftEdges, scanLeftEdges, tsLeftEdges } from './leftEdge';

// yoji draws no stripe, bar or coloured border down the left edge of a card, row, event, chip, quote or toast. A colour
// that means something (a calendar, a project) is a small dot before the title or a tinted fill. This scans the Mac and
// Windows app's styles and fails on a new left-edge accent. The few left-edge marks that are tools rather than
// highlights are listed below, each with its reason.

const root = resolve(__dirname, '../..');
const files = (dir: string, ext: RegExp, deep = true): string[] =>
  readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (deep && e.name !== 'node_modules' ? files(`${dir}/${e.name}`, ext) : []) : ext.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
  );

const scan = (paths: string[]) => scanLeftEdges(paths, (f) => readFileSync(resolve(root, f), 'utf8'));

/** What may stay, each a tool rather than a highlight. */
const ALLOWED: [file: string, at: string, why: string][] = [
  ['src/renderer/src/styles.css', '.nowl::before', 'the cap at the start of the calendar now line'],
  ['src/renderer/src/styles.css', '.cb.on::after', 'the tick drawn inside a checked box'],
  ['src/renderer/src/subtasks.css', '.subrow .tree::before', 'the subtask tree connector'],
  ['src/renderer/src/subtasks.css', '.subrow:not(.last) .tree::after', 'the subtask tree connector'],
  ['src/renderer/src/AgentPanel.css', '.ya-grip::after', 'the agent panel resize grip, shown only on hover or drag'],
];

describe('left-edge accents', () => {
  const app = [
    ...files('src', /\.(css|tsx?)$/),
    'src/renderer/index.html',
    ...files('post', /\.(css|tsx?|html)$/, false),
  ];

  it('are nowhere in the app, apart from the listed tools', () => {
    expect(app.length).toBeGreaterThan(200);
    expect(scan(app).filter((h) => !allowedLeftEdge(ALLOWED)(h))).toEqual([]);
  });

  it('keeps every allowance in use, so the list stays short', () => {
    const hits = scan(app);
    for (const [f, at] of ALLOWED) expect(hits.some((h) => h.startsWith(`${f} ${at}:`)), `${f} ${at}`).toBe(true);
  });
});

describe('the left-edge scan', () => {
  const css = (s: string) => cssLeftEdges(s).map((h) => h.at);
  const ts = (s: string) => tsLeftEdges(s).map((h) => h.why);

  it('finds pseudo-element bars, side borders, inset side shadows and gradient edges', () => {
    expect(css('.a::before{content:"";position:absolute;left:4px;top:4px;bottom:4px;width:3px;border-radius:2px;background:var(--c)}')).toEqual(['.a::before']);
    expect(css('.b::after{content:"";position:absolute;inset:0 auto 0 0;width:2px;background:red}')).toEqual(['.b::after']);
    expect(css('.c{border-left:2px solid var(--b3)}')).toEqual(['.c']);
    expect(css('.d{border-left:1px solid var(--acc)}')).toEqual(['.d']);
    expect(css('.e{border-left-color:var(--c)}')).toEqual(['.e']);
    expect(css('.f{box-shadow:inset 2px 0 0 var(--c),var(--sh-pop)}')).toEqual(['.f']);
    expect(css('.g{background:linear-gradient(90deg,var(--c) 3px,transparent 3px)}')).toEqual(['.g']);
    expect(css('@media (min-width:1px){.h i{position:absolute;left:0;top:0;bottom:0;width:2.5px}}')).toEqual(['.h i']);
  });

  it('lets dots, fills, hairline dividers and top highlights through', () => {
    expect(css('.a::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--c)}')).toEqual([]);
    expect(css('.b{border-left:1px solid var(--b1)}.c{border-left:.5px solid var(--line)}')).toEqual([]);
    expect(css('.d{box-shadow:inset 0 1px 0 var(--hair),inset 0 0 0 1px var(--b2)}')).toEqual([]);
    expect(css('.e{background:color-mix(in oklab,var(--c) 14%,transparent)}')).toEqual([]);
    expect(css('.f::before{content:"";position:absolute;left:18px;right:10px;height:2px;background:var(--acc)}')).toEqual([]);
  });

  it('finds bars and thick side borders in React Native styles and inline styles', () => {
    expect(ts("const s = StyleSheet.create({ stripe: { position: 'absolute', left: 3, top: 3, bottom: 3, width: 3, borderRadius: 2 } });")).toHaveLength(1);
    expect(ts("<View style={[s.chip, { borderLeftColor: k, borderLeftWidth: 2 }]} />")).toEqual(['borderLeftWidth: 2']);
    expect(ts("<div style={{ borderLeft: '3px solid var(--c)' }} />")).toHaveLength(1);
    expect(ts("<div style={{ boxShadow: 'inset 3px 0 0 var(--c)' }} />")).toHaveLength(1);
    expect(ts('<svg><rect x="0" y="0" width="3" height="20" /></svg>')).toHaveLength(1);
    expect(ts("const s = { dot: { width: 6, height: 6, borderRadius: 3 }, col: { position: 'absolute', top: 0, bottom: 0, borderLeftWidth: StyleSheet.hairlineWidth } };")).toEqual([]);
    expect(tsLeftEdges("const s = { stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 2.5 } };")[0]?.at).toBe('stripe');
  });
});
