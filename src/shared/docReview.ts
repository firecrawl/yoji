// A yoji Agent proposal to a document as a diff you review in the page: the version the agent read, the version it
// proposes, and the hunks between them. A hunk is one run of changed top-level blocks between blocks both versions
// share: the base blocks it takes out and the blocks it puts in. Accepting a hunk puts it into the document as it is
// now, found by the blocks around it, so other hunks and your own edits elsewhere stay. A hunk whose blocks changed
// since the agent read them is stale: it is shown, never applied. The server applies hunks (convex/agentReview.ts)
// and the editors draw them (renderer/src/proposalDiff.ts) with these same functions.
import { applyEdit, EditError, type DocumentEdit } from './agentDocuments';
import { parseDocument } from './documentContent';
import type { DocNode } from './documentMarkdown';
import { common, mergeDocuments } from './documentMerge';

/** One run of change: base blocks [from, to) give way to `add`. `id` is its place among the document's hunks. */
export interface Hunk { id: number; from: number; to: number; remove: DocNode[]; add: DocNode[] }

/** A hunk's decision: pending until you accept or reject it. */
export type HunkState = 'pending' | 'accepted' | 'rejected';

/** How one block lines up with the other version: kept as it is, edited in place, taken out or put in. */
export type Step = { kind: 'same'; a: number; b: number } | { kind: 'edit'; a: number; b: number } | { kind: 'del'; a: number } | { kind: 'add'; b: number };

/** A stretch of a text diff. */
export interface Piece { kind: 'same' | 'del' | 'add'; text: string }

/** What an inline leaf (a task chip, a line break) counts as in a block's text, one character, as in the editor. */
export const LEAF = '\uFFFC';

const TEXTBLOCKS = new Set(['paragraph', 'heading', 'codeBlock']);
/** Attribute values the editor fills in on its own: a block that has them reads the same as one without. */
const DEFAULTS: Record<string, Record<string, unknown>> = { orderedList: { start: 1 }, taskItem: { checked: false }, tableCell: { colspan: 1, rowspan: 1 }, tableHeader: { colspan: 1, rowspan: 1 } };

const blocksOf = (content: string): DocNode[] => parseDocument(content).content as DocNode[];
const sorted = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

function markKey(m: NonNullable<DocNode['marks']>[number]): string {
  if (m.type === 'link') return JSON.stringify({ type: 'link', href: m.attrs?.href ?? null });
  const attrs = Object.entries(m.attrs ?? {}).filter(([, v]) => v !== null && v !== undefined);
  return JSON.stringify(attrs.length ? { type: m.type, attrs: sorted(Object.fromEntries(attrs)) } : { type: m.type });
}

/** A node as it reads, whoever wrote it: no null or default attributes, links by their address, adjacent text joined. */
function canon(node: DocNode): unknown {
  const out: Record<string, unknown> = { type: node.type };
  const defaults = DEFAULTS[node.type] ?? {};
  const attrs = Object.entries(node.attrs ?? {}).filter(([k, v]) => v !== null && v !== undefined && defaults[k] !== v);
  if (attrs.length) out.attrs = sorted(Object.fromEntries(attrs));
  if (node.text !== undefined) {
    out.text = node.text;
    const marks = (node.marks ?? []).map(markKey).sort();
    if (marks.length) out.marks = marks;
  }
  if (node.content?.length) {
    const kids: Record<string, unknown>[] = [];
    for (const kid of node.content) {
      const c = canon(kid) as Record<string, unknown>, last = kids[kids.length - 1];
      if (c.type === 'text' && last?.type === 'text' && JSON.stringify(last.marks ?? null) === JSON.stringify(c.marks ?? null)) last.text = String(last.text) + String(c.text);
      else kids.push(c);
    }
    out.content = kids;
  }
  return out;
}

/** A block's identity for lining versions up: equal when the blocks read the same. */
export const blockKey = (node: DocNode): string => JSON.stringify(canon(node));

/** A block's text with each inline leaf as one LEAF character, so offsets match the editor's positions inside it. */
export function inlineText(node: DocNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (!node.content) return TEXTBLOCKS.has(node.type) ? '' : LEAF;
  return node.content.map(inlineText).join('');
}

/** Every word under a block, for how alike two blocks are. */
function wordsOf(node: DocNode): string[] {
  const all: string[] = [];
  const walk = (n: DocNode) => { if (n.type === 'text') all.push(...(n.text ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)); else for (const k of n.content ?? []) walk(k); };
  walk(node);
  return all;
}

/** How alike two blocks read, 0 to 1: the share of their words they have in common. */
export function similarity(a: DocNode, b: DocNode): number {
  const wa = wordsOf(a), wb = wordsOf(b);
  if (!wa.length && !wb.length) return 1;
  const left = new Map<string, number>();
  for (const w of wa) left.set(w, (left.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of wb) {
    const n = left.get(w) ?? 0;
    if (n) { shared++; left.set(w, n - 1); }
  }
  return (2 * shared) / (wa.length + wb.length);
}

/** Whether `b` can be shown as an edit of `a` in place: the same kind of block (a heading at the same level), read alike enough. */
export function pairable(a: DocNode, b: DocNode): number {
  if (a.type !== b.type) return 0;
  const text = TEXTBLOCKS.has(a.type);
  if (text && JSON.stringify(canon({ type: a.type, attrs: a.attrs })) !== JSON.stringify(canon({ type: b.type, attrs: b.attrs }))) return 0;
  if (!text && !a.content?.length) return 0;
  const s = similarity(a, b);
  return s >= (text ? 0.3 : 0.2) ? s : 0;
}

/** Lines up the blocks of two stretches with nothing in common: the most alike pairs in order become edits. */
function pairGap(a: DocNode[], b: DocNode[], i0: number, i1: number, j0: number, j1: number): Step[] {
  const n = i1 - i0, m = j1 - j0, steps: Step[] = [];
  const plain = () => { for (let i = i0; i < i1; i++) steps.push({ kind: 'del', a: i }); for (let j = j0; j < j1; j++) steps.push({ kind: 'add', b: j }); return steps; };
  if (!n || !m || n * m > 10_000) return plain();
  const score = Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => pairable(a[i0 + i]!, b[j0 + j]!)));
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, score[i]![j]! ? score[i]![j]! + best[i + 1]![j + 1]! : 0);
  let i = 0, j = 0;
  const flush = (ti: number, tj: number) => { for (; i < ti; i++) steps.push({ kind: 'del', a: i0 + i }); for (; j < tj; j++) steps.push({ kind: 'add', b: j0 + j }); };
  let ci = 0, cj = 0;
  while (ci < n && cj < m) {
    if (score[ci]![cj]! && best[ci]![cj] === score[ci]![cj]! + best[ci + 1]![cj + 1]!) {
      flush(ci, cj);
      steps.push({ kind: 'edit', a: i0 + ci, b: j0 + cj });
      i = ++ci; j = ++cj;
    } else if (best[ci + 1]![cj]! >= best[ci]![cj + 1]!) ci++;
    else cj++;
  }
  flush(n, m);
  return steps;
}

/** How the blocks of `a` line up with those of `b`: blocks that read the same are kept, the rest are edits, removals and additions. */
export function alignBlocks(a: DocNode[], b: DocNode[]): Step[] {
  const pairs = common(a.map(blockKey), b.map(blockKey));
  const steps: Step[] = [];
  let i = 0, j = 0;
  for (const [pi, pj] of [...pairs, [a.length, b.length] as [number, number]]) {
    steps.push(...pairGap(a, b, i, pi, j, pj));
    if (pi < a.length) steps.push({ kind: 'same', a: pi, b: pj });
    i = pi + 1;
    j = pj + 1;
  }
  return steps;
}

/** The hunks that turn `base` into `proposed`, top to bottom. */
export function buildHunks(base: string, proposed: string): Hunk[] {
  const a = blocksOf(base), b = blocksOf(proposed);
  const pairs = common(a.map(blockKey), b.map(blockKey));
  const hunks: Hunk[] = [];
  let i = 0, j = 0;
  for (const [pi, pj] of [...pairs, [a.length, b.length] as [number, number]]) {
    if (pi > i || pj > j) hunks.push({ id: hunks.length, from: i, to: pi, remove: a.slice(i, pi), add: b.slice(j, pj) });
    i = pi + 1;
    j = pj + 1;
  }
  return hunks;
}

const TOKEN = /\s+|\p{N}+(?:[.,:]\p{N}+)*|[\p{L}\p{N}_'\u2019]+|[^\s\p{L}\p{N}_]/gu;

/**
 * Whether a line's change is small enough to mark inside the line: one word or number swapped for another, put in or
 * taken out. Anything more shows as the whole old block and the whole new one, so marks never crowd each other.
 */
export function wordSwap(pieces: Piece[]): boolean {
  const changed = pieces.flatMap((p, i) => (p.kind === 'same' ? [] : [{ ...p, i }]));
  if (!changed.length || changed.length > 2) return false;
  if (changed.length === 2 && (changed[0]!.kind !== 'del' || changed[1]!.kind !== 'add' || changed[1]!.i !== changed[0]!.i + 1)) return false;
  return changed.every((p) => /^\S+$/.test(p.text));
}

/** A word-by-word diff of two texts. Whitespace alone between two changes joins them, so a rewritten phrase reads as one. */
export function wordDiff(a: string, b: string): Piece[] {
  const ta = a.match(TOKEN) ?? [], tb = b.match(TOKEN) ?? [];
  const raw: Piece[] = [];
  const push = (kind: Piece['kind'], text: string) => { const last = raw[raw.length - 1]; if (last?.kind === kind) last.text += text; else if (text) raw.push({ kind, text }); };
  if (ta.length * tb.length > 250_000) {
    push('del', a);
    push('add', b);
  } else {
    let head = 0;
    while (head < ta.length && head < tb.length && ta[head] === tb[head]) head++;
    let tail = 0;
    while (tail < ta.length - head && tail < tb.length - head && ta[ta.length - 1 - tail] === tb[tb.length - 1 - tail]) tail++;
    push('same', ta.slice(0, head).join(''));
    const n = ta.length - head - tail, m = tb.length - head - tail;
    const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i]![j] = ta[head + i] === tb[head + j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && ta[head + i] === tb[head + j]) { push('same', ta[head + i]!); i++; j++; }
      else if (j < m && (i >= n || t[i]![j + 1]! >= t[i + 1]![j]!)) { push('add', tb[head + j]!); j++; }
      else { push('del', ta[head + i]!); i++; }
    }
    push('same', ta.slice(ta.length - tail).join(''));
  }
  const out: Piece[] = [];
  for (let k = 0; k < raw.length; k++) {
    const p = raw[k]!;
    const changed = (q: Piece | undefined) => !!q && q.kind !== 'same';
    if (p.kind === 'same' && /^\s+$/.test(p.text) && changed(out[out.length - 1]) && changed(raw[k + 1])) {
      out.push({ kind: 'del', text: p.text }, { kind: 'add', text: p.text });
    } else out.push({ ...p });
  }
  const dels: Piece[] = [], adds: Piece[] = [], tidy: Piece[] = [];
  const settle = () => {
    if (dels.length) tidy.push({ kind: 'del', text: dels.map((d) => d.text).join('') });
    if (adds.length) tidy.push({ kind: 'add', text: adds.map((d) => d.text).join('') });
    dels.length = adds.length = 0;
  };
  for (const p of out) {
    if (p.kind === 'del') dels.push(p);
    else if (p.kind === 'add') adds.push(p);
    else { settle(); tidy.push(p); }
  }
  settle();
  return tidy;
}

/**
 * The version a proposal makes from the one the agent read: each edit is made on that version and the results are
 * merged, as Apply saves them one after another (convex/agentDocuments.ts).
 */
export function proposedContent(base: string, edits: DocumentEdit[]): string {
  let out = base;
  for (const e of edits) {
    const one = applyEdit(base, e).content;
    if (out === base) { out = one; continue; }
    const merged = mergeDocuments({ title: '', content: base }, { title: '', content: one }, { title: '', content: out });
    if (!merged) throw new EditError('those edits overlap');
    out = merged.draft.content;
  }
  return out;
}

/** Where each base block is in the current version, for the blocks still there as they were. */
export function placeMap(base: DocNode[], current: DocNode[]): Map<number, number> {
  return new Map(common(base.map(blockKey), current.map(blockKey)));
}

/**
 * Where a hunk goes in the current version: `at` the first block it replaces (or where it inserts) and how many
 * blocks it replaces. Null when it's stale: a block it replaces changed or moved, or nothing it sat next to is left.
 */
export function placeHunk(h: Hunk, map: Map<number, number>, baseLength: number): { at: number; count: number } | null {
  if (h.to > h.from) {
    const first = map.get(h.from);
    if (first === undefined) return null;
    for (let i = h.from + 1; i < h.to; i++) if (map.get(i) !== first + (i - h.from)) return null;
    return { at: first, count: h.to - h.from };
  }
  const before = h.from > 0 ? map.get(h.from - 1) : -1;
  if (before !== undefined) return { at: before + 1, count: 0 };
  const after = h.from < baseLength ? map.get(h.from) : undefined;
  return after === undefined ? null : { at: after, count: 0 };
}

/** Puts hunks into the current version where they still fit. Answers the new content, the ids applied and the ids that were stale. */
export function applyHunks(base: string, current: string, hunks: Hunk[]): { content: string; applied: number[]; stale: number[] } {
  const a = blocksOf(base), doc = parseDocument(current), cur = doc.content as DocNode[];
  const map = placeMap(a, cur);
  const placed: { h: Hunk; at: number; count: number }[] = [], stale: number[] = [];
  for (const h of hunks) {
    const p = placeHunk(h, map, a.length);
    if (p) placed.push({ h, ...p });
    else stale.push(h.id);
  }
  const next = [...cur];
  for (const p of [...placed].sort((x, y) => y.at - x.at || y.count - x.count)) next.splice(p.at, p.count, ...p.h.add);
  const content = JSON.stringify({ ...doc, content: next.length ? next : [{ type: 'paragraph' }] });
  return { content, applied: placed.map((p) => p.h.id), stale };
}

/** The ids of the hunks that no longer fit the current version. */
export function staleHunks(base: string, current: string, hunks: Hunk[]): number[] {
  const a = blocksOf(base), map = placeMap(a, blocksOf(current));
  return hunks.filter((h) => !placeHunk(h, map, a.length)).map((h) => h.id);
}
