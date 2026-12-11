/**
 * Finds left-edge accents: a stripe, bar or coloured side border along an item's left edge, straight or curved.
 * yoji draws none of them. A colour that means something (a calendar, a project) shows as a small dot or a tinted fill.
 * A 1px divider in a neutral border colour (a column rule, a nesting guide) is not an accent.
 * These helpers only read source text; the tests that apply them to the app's files sit beside them.
 */

export type LeftEdgeHit = { line: number; at: string; why: string };

const NEUTRAL = /^(transparent|var\(--(b1|b2|b3|hair|line|line2|tree)\)|[a-z]\.(line|line2|hair|sep))$/;
const BAR = 4.5;

const px = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const t = v.trim();
  if (t === '0' || t === 'none') return 0;
  if (t === 'thin' || t === 'StyleSheet.hairlineWidth' || t === 'hairline') return 1;
  if (t === 'medium') return 3;
  if (t === 'thick') return 5;
  const m = /^(-?\d*\.?\d+)(px)?$/.exec(t);
  return m ? Number(m[1]) : undefined;
};

/** Splits on commas outside parentheses. */
const layers = (v: string) => v.split(/,(?![^()]*\))/).map((s) => s.trim());

/** The width and colour of a border shorthand such as "2px solid var(--b3)". */
function border(v: string): { width: number; color: string } {
  const parts = v.trim().split(/\s+(?![^()]*\))/);
  if (parts.length === 1 && (parts[0] === 'none' || parts[0] === '0')) return { width: 0, color: '' };
  const width = parts.map(px).find((n) => n !== undefined) ?? 3;
  const color = parts.find((p) => px(p) === undefined && !/^(solid|dashed|dotted|double|inset|outset|groove|ridge)$/.test(p)) ?? 'currentcolor';
  return { width, color };
}

const accent = (width: number, color: string) => width > 1 || (width > 0 && !NEUTRAL.test(color.trim()));

/** A left-to-right gradient whose first colour stops hard within 4.5px: a stripe painted into the background. */
function edgeGradient(v: string): boolean {
  for (const m of v.matchAll(/linear-gradient\(/g)) {
    let depth = 1, i = m.index! + m[0].length;
    const start = i;
    for (; i < v.length && depth; i++) depth += v[i] === '(' ? 1 : v[i] === ')' ? -1 : 0;
    const args = layers(v.slice(start, i - 1));
    if (!/^(to right|90deg)$/.test(args[0] ?? '') || args.length < 3) continue;
    const stop = px(args[1]!.split(/\s+(?![^()]*\))/).pop());
    if (stop !== undefined && stop > 0 && stop <= BAR) return true;
  }
  return false;
}

/** Every rule of a stylesheet as [selector, declarations, line], with nested at-rules flattened. */
export function cssRules(css: string): [string, Map<string, string>, number][] {
  const clean = css.replace(/\/\*[^]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  return [...clean.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((m) => {
    const decls = new Map<string, string>();
    for (const d of m[2]!.split(';')) {
      const i = d.indexOf(':');
      if (i > 0) decls.set(d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).replace(/!important/, '').trim());
    }
    return [m[1]!.trim().replace(/\s+/g, ' '), decls, clean.slice(0, m.index! + m[0].indexOf('{')).split('\n').length];
  });
}

/** A bar: at most 4.5px wide, pinned near the left edge, and taller than a dot. */
function bar(get: (k: string) => string | undefined, colour: string | undefined): string | undefined {
  const width = px(get('width'));
  if (width === undefined || width <= 0 || width > BAR) return;
  const inset = get('inset')?.split(/\s+/);
  const left = px(get('left') ?? get('inset-inline-start') ?? (inset ? inset[inset.length === 4 ? 3 : inset.length === 1 ? 0 : 1] : undefined));
  if (left === undefined || left > 12) return;
  const height = px(get('height'));
  if (height !== undefined && height <= width * 2) return;
  if (width <= 1 && colour !== undefined && NEUTRAL.test(colour.trim())) return;
  return `a ${width}px bar at left ${left}px`;
}

/** The left-edge accents in a stylesheet, one per offending declaration. */
export function cssLeftEdges(css: string): LeftEdgeHit[] {
  const hits: LeftEdgeHit[] = [];
  for (const [at, d, line] of cssRules(css)) {
    const hit = (why: string) => hits.push({ line, at, why });
    for (const k of ['border-left', 'border-inline-start']) {
      const v = d.get(k);
      if (v && accent(border(v).width, border(v).color)) hit(`${k}: ${v}`);
    }
    for (const k of ['border-left-width', 'border-inline-start-width']) {
      const w = px(d.get(k));
      if (w !== undefined && w > 1) hit(`${k}: ${d.get(k)}`);
    }
    for (const k of ['border-left-color', 'border-inline-start-color']) {
      const v = d.get(k);
      if (v && !NEUTRAL.test(v)) hit(`${k}: ${v}`);
    }
    const shadow = d.get('box-shadow');
    if (shadow)
      for (const l of layers(shadow)) {
        if (!/\binset\b/.test(l)) continue;
        const rest = l.replace(/\binset\b/, '').trim();
        const lengths = rest.split(/\s+(?![^()]*\))/);
        const nums = lengths.map(px);
        const [x, y] = nums;
        const color = lengths.filter((_, i) => nums[i] === undefined).join(' ');
        if (x !== undefined && x > 0 && y === 0 && (nums[2] ?? 0) === 0 && accent(x, color)) hit(`box-shadow: ${l}`);
      }
    for (const k of ['background', 'background-image']) {
      const v = d.get(k);
      if (v && edgeGradient(v)) hit(`${k}: ${v}`);
    }
    const b = bar((k) => d.get(k), d.get('background') ?? d.get('background-color'));
    if (b && (/^(absolute|fixed)$/.test(d.get('position') ?? '') || /::?(before|after)/.test(at))) hit(b);
  }
  return hits;
}

const value = (body: string, key: string) => {
  const m = new RegExp(`(?:^|[,{\\s])${key}\\s*:\\s*('[^']*'|"[^"]*"|\\\`[^\\\`]*\\\`|[^,}\\n]+)`).exec(body);
  return m ? m[1]!.trim().replace(/^['"\`]|['"\`]$/g, '') : undefined;
};

/** The left-edge accents in a TS or TSX file: React Native styles and inline web styles. */
export function tsLeftEdges(source: string): LeftEdgeHit[] {
  const hits: LeftEdgeHit[] = [];
  const lineOf = (i: number) => source.slice(0, i).split('\n').length;
  for (const m of source.matchAll(/\{([^{}]*)\}/g)) {
    const body = m[1]!;
    if (!/:/.test(body)) continue;
    const line = lineOf(m.index!);
    const at = /(\w+)\s*:\s*$/.exec(source.slice(Math.max(0, m.index! - 60), m.index!))?.[1] ?? body.trim().replace(/\s+/g, ' ').slice(0, 80);
    const hit = (why: string) => hits.push({ line, at, why });
    for (const k of ['borderLeftWidth', 'borderStartWidth']) {
      const v = value(body, k);
      const w = px(v);
      if (v && (w === undefined ? !/hairlineWidth/.test(v) : w > 1)) hit(`${k}: ${v}`);
    }
    for (const k of ['borderLeft', 'borderInlineStart']) {
      const v = value(body, k);
      if (v && accent(border(v).width, border(v).color)) hit(`${k}: ${v}`);
    }
    const shadow = value(body, 'boxShadow');
    if (shadow) for (const h of cssLeftEdges(`x{box-shadow:${shadow}}`)) hit(h.why);
    if (/position:\s*['"](absolute|fixed)['"]/.test(body)) {
      const b = bar((k) => value(body, k), value(body, 'backgroundColor'));
      if (b) hit(b);
    }
  }
  for (const m of source.matchAll(/<rect\b[^>]*>/g)) {
    const attr = (k: string) => /=\{?["']?(-?[\d.]+)/.exec(m[0].split(new RegExp(`\\s${k}`))[1] ?? '')?.[1];
    const x = Number(attr('x') ?? 0);
    const w = Number(attr('width'));
    const h = Number(attr('height'));
    if (x <= 1 && w > 0 && w <= BAR && h > w * 2) hits.push({ line: lineOf(m.index!), at: m[0].slice(0, 80), why: `an svg rect ${w} wide at x ${x}` });
  }
  return hits;
}

/** The CSS inside an HTML file's style tags, with every line kept in place. */
export const htmlCss = (html: string) => html.replace(/<style[^>]*>([^]*?)<\/style>|[^]/g, (all, css?: string) => css ?? (all === '\n' ? '\n' : ' '));

/** Every left-edge accent in these files, as "file selector-or-style: why". */
export function scanLeftEdges(paths: string[], read: (path: string) => string): string[] {
  return paths.flatMap((f) => {
    const text = read(f);
    const hits = f.endsWith('.css') ? cssLeftEdges(text) : f.endsWith('.html') ? cssLeftEdges(htmlCss(text)) : tsLeftEdges(text);
    return hits.map((h) => `${f} ${h.at}: ${h.why}`);
  });
}

/** Whether a hit from scanLeftEdges is one of these [file, selector-or-style, reason] allowances. */
export const allowedLeftEdge = (list: readonly (readonly [string, string, string])[]) => (hit: string) => list.some(([f, at]) => hit.startsWith(`${f} ${at}:`));
