// A yoji Agent proposal drawn in the page as a tracked diff: text it takes out struck through in red, text it puts in
// highlighted in green, whole blocks taken out or put in marked the same way, and an Accept and Reject row under each
// hunk. A bar at the bottom counts the hunks, steps between them, and accepts or rejects them all. The document stays
// yours to edit while it shows: the diff is decorations over the page as it is now (src/shared/docReview.ts places
// each hunk by the blocks around it), never saved, and a hunk whose blocks you changed shows as stale with only Reject.
// Accepting or rejecting runs the app's own call (options.decide). The page shows the result at once, with the old
// hunk fading out over the new text and the page below gliding to its new place, and the server's save lands under it
// unchanged. Both apps run this: the Mac's editor and the phone's WebView editor.
import { Extension, type Editor } from '@tiptap/core';
import { DOMSerializer, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { alignBlocks, blockKey, LEAF, placeHunk, placeMap, wordDiff, wordSwap, type Hunk, type HunkState } from '../../shared/docReview';
import type { DocNode } from '../../shared/documentMarkdown';
import { parseDocument } from '../../shared/documentContent';
import { DUR, EASE, easeCss } from '../../shared/motion';
import { t } from '../../shared/i18n';

export interface ReviewHunk extends Hunk { state: HunkState }
/** A proposal waiting for review in this document: `id` names it (the app's own key), `base` is the version the agent read. */
export interface Review { id: string; base: string; hunks: ReviewHunk[] }
export type Decision = 'accept' | 'reject';
/** What the app's call answered: the step it made (for Undo) and the hunks it found stale. */
export interface Decided { ok: boolean; step: string | null; stale: number[] }

export interface ReviewOptions {
  decide: (review: Review, decision: Decision, hunks: number[]) => Promise<Decided>;
  undo?: (review: Review, step: string) => Promise<boolean>;
  /** A step was made: the Mac puts it on ⌘Z. */
  onStep?: (review: Review, step: string) => void;
  onError: (message: string) => void;
  /** Where the bar goes; it is placed at the bottom of this element. */
  barHost: () => HTMLElement | null;
  /** Writes a tooltip's shortcut hints the way this computer shows them (⌘ on a Mac, Ctrl elsewhere). */
  keyText?: (text: string) => string;
  /** The primary modifier is down: ⌘ on a Mac, Ctrl elsewhere. */
  primaryDown?: (event: KeyboardEvent) => boolean;
}

type Mode = 'pending' | 'stale' | 'accepting' | 'rejecting';
interface Shown { id: number; mode: Mode }
interface DiffState { review: Review | null; base: DocNode[]; local: Map<number, Decision>; current: number | null; deco: DecorationSet; shown: Shown[] }
type Meta = { review: Review | null } | { local: [number, Decision | null][] } | { current: number | null };

export const proposalKey = new PluginKey<DiffState>('yoji-proposal-diff');

const reduced = (): boolean => typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function' || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const TEXTISH = new Set(['paragraph', 'heading', 'codeBlock']);
const CONTAINERS = new Set(['bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'blockquote']);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Which way each hunk shows: undecided ones as a diff (stale when it no longer fits), ones you just decided as their result until the server's answer lands. */
function modes(doc: PMNode, s: Pick<DiffState, 'review' | 'base' | 'local'>): { mode: Mode; h: ReviewHunk; at: number; count: number }[] {
  if (!s.review) return [];
  const cur: DocNode[] = [];
  doc.forEach((n) => void cur.push(n.toJSON() as DocNode));
  const map = placeMap(s.base, cur), out: { mode: Mode; h: ReviewHunk; at: number; count: number }[] = [];
  for (const h of s.review.hunks) {
    const local = s.local.get(h.id), p = placeHunk(h, map, s.base.length);
    const landed = !p || (h.add.length > 0 && h.add.every((b, k) => cur[p.at + k] && blockKey(cur[p.at + k]!) === blockKey(b)) && p.count === 0);
    if (local === 'reject' && h.state !== 'accepted') {
      if (h.state === 'pending' && p) out.push({ mode: 'rejecting', h, ...p });
      continue;
    }
    if (local === 'accept' && h.state !== 'rejected') {
      if ((h.state === 'pending' || !landed) && p) out.push({ mode: 'accepting', h, ...p });
      continue;
    }
    if (h.state !== 'pending') continue;
    if (p) out.push({ mode: 'pending', h, ...p });
    else {
      let at = 0;
      for (let i = h.from - 1; i >= 0; i--) { const m = map.get(i); if (m !== undefined) { at = m + 1; break; } }
      out.push({ mode: 'stale', h, at, count: 0 });
    }
  }
  return out;
}

/** A list item or quote that holds one line on both sides and changed more than a word: it shows whole, old then new. */
function oneLine(a: PMNode, b: PMNode): boolean {
  const line = (n: PMNode) => (n.childCount === 1 && n.firstChild!.isTextblock ? n.firstChild! : null);
  const la = line(a), lb = line(b);
  if (!la || !lb || la.type !== lb.type) return false;
  return !wordSwap(wordDiff(la.textBetween(0, la.content.size, undefined, LEAF), lb.textBetween(0, lb.content.size, undefined, LEAF)));
}

function build(doc: PMNode, schema: Schema, s: Omit<DiffState, 'deco' | 'shown'>): { deco: DecorationSet; shown: Shown[] } {
  if (!s.review) return { deco: DecorationSet.empty, shown: [] };
  const review = s.review, serializer = DOMSerializer.fromSchema(schema), decos: Decoration[] = [];
  const offs: number[] = [], kids: PMNode[] = [];
  doc.forEach((n, off) => { kids.push(n); offs.push(off); });
  const posOf = (i: number) => (i < offs.length ? offs[i]! : doc.content.size);
  const list = modes(doc, s);
  for (const { mode, h, at, count } of list) {
    const tag = { 'data-hunk': String(h.id) };
    const cur = s.current === h.id && mode === 'pending' ? ' pd-current' : '';
    let side = 0;
    const keyOf = (part: string) => review.id + ':' + h.id + ':' + mode + ':' + part;
    const widget = (pos: number, make: () => HTMLElement, part: string) => decos.push(Decoration.widget(pos, () => {
      const d = make();
      d.dataset.hunk = String(h.id);
      d.dataset.w = '';
      d.contentEditable = 'false';
      return d;
    }, { side: ++side, key: keyOf(part), ignoreSelection: true, stopEvent: () => true }));
    const nodeDom = (node: PMNode, cls: string) => () => {
      const d = serializer.serializeNode(node) as HTMLElement;
      d.classList.add(...cls.split(' ').filter(Boolean));
      return d;
    };
    const mark = (from: number, to: number, cls: string) => decos.push(Decoration.node(from, to, { class: cls + cur, ...tag }));
    const del = mode === 'accepting' ? 'pd-gone' : mode === 'rejecting' ? 'pd-settle' : 'pd-del';
    const add = mode === 'accepting' ? 'pd-landed' : 'pd-add';
    if (mode === 'stale') {
      widget(posOf(at), () => {
        const box = el('div', 'pd-stale');
        box.append(el('div', 'pd-stale-note', t('docs.review.stale')));
        for (const b of h.add) { try { box.append(serializer.serializeNode(schema.nodeFromJSON(b))); } catch { /* a block this editor can't draw */ } }
        return box;
      }, 'stale');
    } else if (mode === 'rejecting') {
      for (let i = at; i < at + count; i++) mark(posOf(i), posOf(i) + kids[i]!.nodeSize, 'pd-settle');
    } else {
      const aNodes = kids.slice(at, at + count), aPos = offs.slice(at, at + count);
      let bNodes: PMNode[];
      try { bNodes = h.add.map((b) => schema.nodeFromJSON(b)); } catch { bNodes = []; }
      const run = (as: PMNode[], ps: number[], bs: PMNode[], end: number, path: string) => {
        const steps = alignBlocks(as.map((n) => n.toJSON() as DocNode), bs.map((n) => n.toJSON() as DocNode));
        let point = as.length ? ps[0]! : end;
        for (const st of steps) {
          if (st.kind === 'same') { point = ps[st.a]! + as[st.a]!.nodeSize; continue; }
          if (st.kind === 'add') { widget(point, nodeDom(bs[st.b]!, add), path + 'a' + st.b); continue; }
          const a = as[st.a]!, pos = ps[st.a]!;
          point = pos + a.nodeSize;
          if (st.kind === 'del') { mark(pos, pos + a.nodeSize, del); continue; }
          const b = bs[st.b]!;
          if (a.isTextblock && b.isTextblock) {
            const ta = a.textBetween(0, a.content.size, undefined, LEAF), tb = b.textBetween(0, b.content.size, undefined, LEAF);
            const pieces = wordDiff(ta, tb);
            if (wordSwap(pieces)) {
              mark(pos, pos + a.nodeSize, mode === 'accepting' ? 'pd-settle' : 'pd-edit');
              let oa = 0, ob = 0;
              for (const [k, p] of pieces.entries()) {
                if (p.kind === 'same') { oa += p.text.length; ob += p.text.length; continue; }
                if (p.kind === 'del') { decos.push(Decoration.inline(pos + 1 + oa, pos + 1 + oa + p.text.length, { class: (mode === 'accepting' ? 'pd-gone' : 'pd-del-text') + cur, ...tag })); oa += p.text.length; continue; }
                const slice = b.content.cut(ob, ob + p.text.length);
                widget(pos + 1 + oa, () => {
                  const span = el('span', (mode === 'accepting' ? 'pd-landed-text' : 'pd-add-text'));
                  span.append(serializer.serializeFragment(slice));
                  return span;
                }, path + 'e' + st.a + ':' + k);
                ob += p.text.length;
              }
              continue;
            }
          } else if (a.type === b.type && CONTAINERS.has(a.type.name) && !TEXTISH.has(a.type.name) && !oneLine(a, b)) {
            const cs: PMNode[] = [], cps: number[] = [], bcs: PMNode[] = [];
            a.forEach((c, off) => { cs.push(c); cps.push(pos + 1 + off); });
            b.forEach((c) => void bcs.push(c));
            if (mode !== 'accepting') mark(pos, pos + a.nodeSize, 'pd-edit-box');
            run(cs, cps, bcs, pos + a.nodeSize - 1, path + st.a + '.');
            continue;
          }
          mark(pos, pos + a.nodeSize, del);
          widget(point, nodeDom(b, add), path + 'r' + st.b);
        }
      };
      run(aNodes, aPos, bNodes, posOf(at), '');
    }
  }
  return { deco: DecorationSet.create(doc, decos), shown: list.map((x) => ({ id: x.h.id, mode: x.mode })) };
}

/**
 * The fade and glide when hunks settle. Before the change, the hunk's blocks are copied into a ghost over the page;
 * after it, the ghost fades out over the new text, new blocks fade in, and every block that moved glides from where it
 * was. Starting another one finishes the last at once, so presses in a row never stack. Nothing moves with reduced motion.
 */
class Motion {
  private running: Animation[] = [];
  private ghost: HTMLElement | null = null;
  private tops = new WeakMap<Element, number>();
  private armed = 0;
  private region: number[] = [];

  constructor(private view: EditorView) {}

  finish(): void {
    for (const a of this.running) a.finish();
    this.running = [];
    this.ghost?.remove();
    this.ghost = null;
  }

  /** Remembers where each block is, so the next change can glide them. */
  remember(): void {
    for (const c of Array.from(this.view.dom.children)) this.tops.set(c, (c as HTMLElement).offsetTop);
  }

  /** Changes drawn within `ms` animate: moved blocks glide, and new parts of a hunk fade in. */
  arm(ms: number): void {
    if (reduced()) return;
    this.armed = performance.now() + ms;
    this.remember();
  }

  /** Copies the blocks of these hunks into a ghost over the page, to fade out once the change is drawn. */
  snapshot(ids: number[]): void {
    if (reduced()) return;
    this.finish();
    this.region = ids;
    const dom = this.view.dom as HTMLElement, host = dom.parentElement;
    if (!host) return;
    const marked = ids.flatMap((id) => Array.from(dom.querySelectorAll('[data-hunk="' + id + '"]')));
    const tops = new Set<Element>();
    for (const m of marked) {
      let e: Element | null = m;
      while (e && e.parentElement !== dom) e = e.parentElement;
      if (e) tops.add(e);
    }
    if (!tops.size) return;
    const hostBox = host.getBoundingClientRect(), ghost = el('div', dom.className + ' pd-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    for (const top of tops) {
      const r = top.getBoundingClientRect(), copy = top.cloneNode(true) as HTMLElement;
      copy.removeAttribute('contenteditable');
      Object.assign(copy.style, { position: 'absolute', margin: '0', left: r.left - hostBox.left + 'px', top: r.top - hostBox.top + 'px', width: r.width + 'px', boxSizing: 'border-box' });
      ghost.append(copy);
    }
    host.append(ghost);
    this.ghost = ghost;
  }

  /** After the change is drawn: the ghost fades out, new blocks fade in, moved blocks glide. */
  settle(): void {
    const now = performance.now();
    if (now > this.armed) { this.ghost?.remove(); this.ghost = null; return; }
    const base = { duration: DUR.slow, easing: easeCss(EASE.standard) };
    if (this.ghost) {
      const g = this.ghost;
      const a = g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.instant + 20, easing: easeCss(EASE.exit), fill: 'forwards' });
      a.onfinish = () => g.remove();
      this.running.push(a);
      this.ghost = null;
    }
    const view = window.innerHeight, region = this.region.map((id) => '[data-hunk="' + id + '"]').join(',');
    this.region = [];
    const fade = { duration: DUR.base, delay: DUR.instant - 20, easing: easeCss(EASE.enter), fill: 'backwards' as const };
    for (const c of Array.from(this.view.dom.children) as HTMLElement[]) {
      if (!c.offsetParent) continue;
      const was = this.tops.get(c), top = c.offsetTop, box = c.getBoundingClientRect();
      if (box.bottom < -200 || box.top > view + 200) continue;
      const mine = region ? c.matches(region) || !!c.querySelector(region) : c.matches('[data-hunk]') || !!c.querySelector('[data-hunk]');
      if (mine && (region || was === undefined)) this.running.push(c.animate([{ opacity: 0 }, { opacity: 1 }], fade));
      if (was !== undefined && Math.abs(was - top) > 0.5) this.running.push(c.animate([{ transform: 'translateY(' + (was - top) + 'px)' }, { transform: 'none' }], base));
    }
    this.remember();
  }
}

/** The bar at the bottom of the document: where you are among the hunks, previous and next, Undo after a step, and Reject all and Accept all. */
class ReviewBar {
  readonly root = el('div', 'pd-bar');
  private label = el('span', 'pd-count');
  private stale = el('span', 'pd-stale-n');
  private undoButton = el('button', 'pd-btn', t('docs.review.undo'));
  private shownFor = '';

  constructor(keys: (text: string) => string, private act: (what: 'prev' | 'next' | 'acceptAll' | 'rejectAll' | 'undo') => void) {
    this.root.setAttribute('role', 'toolbar');
    this.root.setAttribute('aria-label', t('docs.review.bar'));
    this.root.tabIndex = -1;
    const icon = (d: string, label: string, what: 'prev' | 'next', tip: string) => {
      const b = el('button', 'pd-icon');
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.title = keys(tip);
      b.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg>';
      b.addEventListener('click', () => this.act(what));
      return b;
    };
    const text = (label: string, cls: string, what: 'acceptAll' | 'rejectAll' | 'undo', b = el('button', 'pd-btn ' + cls, label)) => {
      b.type = 'button';
      b.addEventListener('click', () => this.act(what));
      return b;
    };
    this.root.append(el('span', 'pd-who', t('docs.review.who')), icon('M10 4 6 8l4 4', t('docs.review.prev'), 'prev', t('docs.review.prevKeys', { keys: 'K' })), this.label, icon('m6 4 4 4-4 4', t('docs.review.next'), 'next', t('docs.review.nextKeys', { keys: 'J' })), this.stale, el('span', 'pd-sp'), text('', '', 'undo', this.undoButton), text(t('docs.review.rejectAll'), '', 'rejectAll'), text(t('docs.review.acceptAll'), 'acc', 'acceptAll'));
  }

  show(host: HTMLElement | null, n: number, total: number, stale: number, canUndo: boolean, accept: boolean): void {
    if (host && this.root.parentElement !== host) {
      host.classList.add('pd-bar-host');
      host.append(this.root);
    }
    const on = total > 0;
    this.root.classList.toggle('on', on);
    this.root.inert = !on;
    if (!on) return;
    const face = n + '/' + total + '/' + stale + '/' + canUndo + '/' + accept;
    if (face === this.shownFor) return;
    this.shownFor = face;
    this.label.textContent = t('docs.review.position', { n, count: total });
    this.stale.textContent = stale ? t('docs.review.staleCount', { count: stale }) : '';
    this.undoButton.hidden = !canUndo;
    (this.root.querySelector('.pd-btn.acc') as HTMLButtonElement).disabled = !accept;
  }

  destroy(): void {
    this.root.remove();
  }
}

/** The proposal diff: decorations from the plugin state, the rows' buttons and the bar acting through `options`. */
export function proposalPlugin(options: ReviewOptions): Plugin<DiffState> {
  return new Plugin<DiffState>({
    key: proposalKey,
    state: {
      init: () => ({ review: null, base: [], local: new Map(), current: null, deco: DecorationSet.empty, shown: [] }),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(proposalKey) as Meta | undefined;
        if (!meta && !tr.docChanged) return prev;
        let next: DiffState = { ...prev };
        if (meta && 'review' in meta) {
          const same = prev.review?.id === meta.review?.id;
          let base: DocNode[] = same ? prev.base : [];
          if (!same && meta.review) { try { base = parseDocument(meta.review.base).content as DocNode[]; } catch { base = []; } }
          next = { ...next, review: meta.review, base, local: same ? prev.local : new Map(), current: same ? prev.current : null };
        }
        if (meta && 'local' in meta) {
          const local = new Map(prev.local);
          for (const [id, d] of meta.local) { if (d) local.set(id, d); else local.delete(id); }
          next = { ...next, local };
        }
        if (meta && 'current' in meta) next = { ...next, current: meta.current };
        if (!next.review) return { ...next, deco: DecorationSet.empty, shown: [] };
        const built = build(state.doc, state.schema, next);
        const open = built.shown.filter((x) => x.mode === 'pending' || x.mode === 'stale').map((x) => x.id);
        if (next.current === null || !open.includes(next.current)) next = { ...next, current: open.find((id) => next.current === null || id > next.current) ?? open[0] ?? null };
        return { ...next, ...built };
      },
    },
    props: {
      decorations: (state) => proposalKey.getState(state)?.deco,
    },
    view: (view) => new ReviewView(view, options),
  });
}

const ICON_REJECT = 'M4.5 4.5l7 7M11.5 4.5l-7 7', ICON_ACCEPT = 'M3.5 8.5l3 3 6-7';
const svg = (d: string): string => '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg>';
const typing = (target: EventTarget | null): boolean => {
  const e = target as (Element & { isContentEditable?: boolean }) | null;
  return typeof e?.closest === 'function' && (!!e.isContentEditable || !!e.closest('input,textarea,select,[contenteditable="true"],[role="combobox"]'));
};

/**
 * Reject and Accept for one hunk: a small pill on the hunk's top-right edge, in the margin when the page has room and
 * just above the hunk when it doesn't. It shows for the hunk under the pointer (or the one you tapped), and for the
 * current hunk once you reach it from the bar, the keyboard or a card. It lives beside the editor, never inside it, so it
 * takes no room in the page.
 */
class HunkControls {
  readonly pill = el('div', 'pd-pill');
  private accept: HTMLButtonElement;
  /** The hunk under the pointer, or the one last tapped. */
  hover: number | null = null;
  /** The current hunk was reached from the bar, the keyboard or a card (not by clicking into the text). */
  focused = false;

  constructor(private view: EditorView, act: (decision: Decision, id: number) => void, keys: (text: string) => string) {
    this.pill.setAttribute('role', 'group');
    this.pill.setAttribute('aria-label', t('docs.review.bar'));
    const button = (decision: Decision, d: string, label: string, tip: string) => {
      const b = el('button', 'pd-icon ' + (decision === 'accept' ? 'acc' : 'rej'));
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.title = keys(tip);
      b.innerHTML = svg(d);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const id = Number(this.pill.dataset.hunk);
        if (this.pill.dataset.hunk !== undefined && Number.isFinite(id)) act(decision, id);
      });
      return b;
    };
    this.accept = button('accept', ICON_ACCEPT, t('docs.review.accept'), t('docs.review.acceptKeys', { keys: 'Y  ⌘↵' }));
    this.pill.append(button('reject', ICON_REJECT, t('docs.review.reject'), t('docs.review.rejectKeys', { keys: 'N  ⌘⌫' })), this.accept);
  }

  /** The hunk at a point on screen: the one the pointer is over, or the one whose rows it is level with, out into the margin. */
  hunkAt(target: EventTarget | null, x: number, y: number, open: number[]): number | null {
    if ((target as Element | null)?.closest?.('.pd-pill')) return this.hover;
    const hit = (target as Element | null)?.closest?.('[data-hunk]') as HTMLElement | null;
    if (hit && this.view.dom.contains(hit) && open.includes(Number(hit.dataset.hunk))) return Number(hit.dataset.hunk);
    const col = this.view.dom.getBoundingClientRect();
    if (x < col.left - 32 || x > col.right + 96) return null;
    for (const id of open) {
      const box = this.box(id);
      if (box && y >= box.top - 6 && y <= box.bottom + 6) return id;
    }
    return null;
  }

  /** Where a hunk's drawn parts are, top to bottom, on screen. */
  private box(id: number): { top: number; bottom: number } | null {
    let top = Infinity, bottom = -Infinity;
    for (const e of Array.from(this.view.dom.querySelectorAll('[data-hunk="' + id + '"]'))) {
      const r = e.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      top = Math.min(top, r.top);
      bottom = Math.max(bottom, r.bottom);
    }
    return top === Infinity ? null : { top, bottom };
  }

  /** Puts the pill where it belongs now, or hides it. */
  place(s: DiffState | undefined): void {
    const host = this.view.dom.parentElement;
    if (!host) return;
    if (this.pill.parentElement !== host) host.append(this.pill);
    const open = s?.shown.filter((x) => x.mode === 'pending' || x.mode === 'stale') ?? [];
    const pick = (id: number | null | undefined) => (id === null || id === undefined ? undefined : open.find((x) => x.id === id));
    const which = pick(this.hover) ?? (this.focused ? pick(s?.current) : undefined);
    this.pill.classList.toggle('on', !!which);
    if (!which) {
      delete this.pill.dataset.hunk;
      return;
    }
    this.pill.dataset.hunk = String(which.id);
    this.accept.hidden = which.mode === 'stale';
    const box = this.box(which.id);
    if (!box) return;
    const at = host.getBoundingClientRect(), col = this.view.dom.getBoundingClientRect();
    const w = this.pill.offsetWidth, h = this.pill.offsetHeight;
    let page: Element | null = host.parentElement, room = 0;
    while (page && page !== document.body) {
      const r = page.getBoundingClientRect();
      if (r.right > col.right + 1) { room = Math.min(r.right, document.documentElement.clientWidth) - col.right; break; }
      page = page.parentElement;
    }
    const margin = room >= w + 12;
    const x = margin ? col.right - at.left + 8 : col.right - at.left - w;
    const y = margin ? box.top - at.top - 4 : box.top - at.top - h - 6;
    this.pill.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)';
  }

  destroy(): void {
    this.pill.remove();
  }
}

class ReviewView {
  private motion: Motion;
  private bar: ReviewBar;
  private controls: HunkControls;
  private lastStep: { review: Review; step: string } | null = null;
  private resized: ResizeObserver | null = null;
  private open = (): number[] => proposalKey.getState(this.view.state)?.shown.filter((x) => x.mode === 'pending' || x.mode === 'stale').map((x) => x.id) ?? [];
  private hovered = (id: number | null) => {
    if (id === this.controls.hover) return;
    this.controls.hover = id;
    this.controls.place(proposalKey.getState(this.view.state));
  };
  private move = (event: MouseEvent) => this.hovered(this.controls.hunkAt(event.target, event.clientX, event.clientY, this.open()));
  private leave = () => this.hovered(null);
  private tap = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') return;
    this.hovered(this.controls.hunkAt(event.target, event.clientX, event.clientY, this.open()));
  };
  private typed = () => {
    if (!this.controls.focused) return;
    this.controls.focused = false;
    this.controls.place(proposalKey.getState(this.view.state));
  };
  /** Y or ⌘↵ accepts the current hunk, N or ⌘⌫ rejects it, J and K step: only while you aren't typing somewhere. */
  private key = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
    const s = proposalKey.getState(this.view.state), open = this.open();
    if (!s?.review || !open.length || !this.view.dom.isConnected || this.view.dom.checkVisibility?.() === false) return;
    const active = document.activeElement, host = this.view.dom.parentElement;
    if (typing(event.target) || typing(active)) return;
    if (active && active !== document.body && !host?.contains(active) && !this.bar.root.contains(active)) return;
    const primary = this.options.primaryDown?.(event) ?? (event.metaKey || event.ctrlKey), plain = !event.metaKey && !event.ctrlKey;
    const k = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const what = (plain && k === 'y') || (primary && k === 'Enter') ? 'accept' : (plain && k === 'n') || (primary && k === 'Backspace') ? 'reject' : plain && k === 'j' ? 'next' : plain && k === 'k' ? 'prev' : null;
    if (!what) return;
    event.preventDefault();
    event.stopPropagation();
    if (what === 'next' || what === 'prev') return void this.step(what);
    const id = s.current !== null && open.includes(s.current) ? s.current : open[0]!;
    if (what === 'accept' && !s.shown.some((x) => x.id === id && x.mode === 'pending')) return;
    this.controls.focused = true;
    void this.decide(what, [id]);
  };

  constructor(private view: EditorView, private options: ReviewOptions) {
    const keys = options.keyText ?? ((x: string) => x);
    this.motion = new Motion(view);
    this.controls = new HunkControls(view, (decision, id) => void this.decide(decision, [id]), keys);
    this.bar = new ReviewBar(keys, (what) => {
      const s = proposalKey.getState(this.view.state);
      if (!s?.review) return;
      const open = s.shown.filter((x) => x.mode === 'pending' || x.mode === 'stale').map((x) => x.id);
      const fresh = s.shown.filter((x) => x.mode === 'pending').map((x) => x.id);
      if (what === 'undo') return void this.undo();
      if (what === 'acceptAll') return void this.decide('accept', fresh);
      if (what === 'rejectAll') return void this.decide('reject', open);
      this.step(what);
    });
    const host = view.dom.parentElement;
    host?.classList.add('pd-host');
    host?.addEventListener('mousemove', this.move);
    host?.addEventListener('mouseleave', this.leave);
    host?.addEventListener('pointerdown', this.tap);
    view.dom.addEventListener('focus', this.typed);
    globalThis.addEventListener('keydown', this.key, true);
    if (typeof ResizeObserver === 'function') {
      this.resized = new ResizeObserver(() => this.controls.place(proposalKey.getState(this.view.state)));
      this.resized.observe(view.dom);
    }
    this.update();
  }

  /** Moves to the next or previous hunk that waits, round the end. */
  step(what: 'next' | 'prev'): void {
    const s = proposalKey.getState(this.view.state), open = this.open();
    if (!s || !open.length) return;
    const i = s.current === null ? -1 : open.indexOf(s.current);
    const to = open[i < 0 && what === 'next' ? 0 : (i + (what === 'next' ? 1 : open.length - 1)) % open.length];
    if (to !== undefined) this.focus(to);
  }

  update(): void {
    const s = proposalKey.getState(this.view.state);
    const open = s?.shown.filter((x) => x.mode === 'pending' || x.mode === 'stale') ?? [];
    const n = s?.current === null || s?.current === undefined ? 0 : open.findIndex((x) => x.id === s.current) + 1;
    this.bar.show(this.options.barHost(), n, open.length, open.filter((x) => x.mode === 'stale').length, !!this.lastStep && this.lastStep.review.id === s?.review?.id, open.some((x) => x.mode === 'pending'));
    for (const e of Array.from(this.view.dom.querySelectorAll('[data-w][data-hunk]')) as HTMLElement[]) e.classList.toggle('pd-current', Number(e.dataset.hunk) === s?.current);
    this.controls.place(s);
    if (s?.review) this.motion.settle();
  }

  /** Scrolls a hunk into view and makes it the current one. */
  focus(id: number): void {
    this.controls.focused = true;
    if (!this.view.hasFocus() && !this.bar.root.contains(document.activeElement)) this.bar.root.focus({ preventScroll: true });
    this.view.dispatch(this.view.state.tr.setMeta(proposalKey, { current: id } satisfies Meta));
    const first = this.view.dom.querySelector('[data-hunk="' + id + '"]');
    (first as HTMLElement | null)?.scrollIntoView?.({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
  }

  async decide(decision: Decision, ids: number[]): Promise<void> {
    const s = proposalKey.getState(this.view.state);
    if (!s?.review || !ids.length) return;
    const review = s.review;
    this.motion.snapshot(ids);
    this.motion.arm(DUR.slow * 3);
    this.view.dispatch(this.view.state.tr.setMeta(proposalKey, { local: ids.map((id) => [id, decision]) } satisfies Meta));
    if (this.view.hasFocus()) (this.view.dom as HTMLElement).blur();
    this.bar.root.focus({ preventScroll: true });
    try {
      const r = await this.options.decide(review, decision, ids);
      const back = ids.filter((id) => r.stale.includes(id) || !r.ok);
      if (back.length) {
        this.motion.arm(DUR.slow * 2);
        this.view.dispatch(this.view.state.tr.setMeta(proposalKey, { local: back.map((id) => [id, null]) } satisfies Meta));
        this.options.onError(r.stale.length ? t('docs.review.wentStale', { count: r.stale.length }) : t('docs.review.failed'));
      }
      if (r.step) {
        this.lastStep = { review, step: r.step };
        this.options.onStep?.(review, r.step);
        this.update();
      }
    } catch (e) {
      this.view.dispatch(this.view.state.tr.setMeta(proposalKey, { local: ids.map((id) => [id, null]) } satisfies Meta));
      this.options.onError(e instanceof Error ? e.message : String(e));
    }
  }

  async undo(): Promise<void> {
    const last = this.lastStep;
    if (!last || !this.options.undo) return;
    this.lastStep = null;
    this.update();
    this.expectUndo();
    if (!(await this.options.undo(last.review, last.step).catch(() => false))) this.options.onError(t('docs.review.undoFailed'));
  }

  /** An undo is on its way from the server: the blocks it brings back fade in and the page glides around them. */
  expectUndo(): void {
    this.lastStep = null;
    this.motion.arm(1500);
  }

  destroy(): void {
    this.motion.finish();
    this.bar.destroy();
    this.controls.destroy();
    this.resized?.disconnect();
    const host = this.view.dom.parentElement;
    host?.removeEventListener('mousemove', this.move);
    host?.removeEventListener('mouseleave', this.leave);
    host?.removeEventListener('pointerdown', this.tap);
    this.view.dom.removeEventListener('focus', this.typed);
    globalThis.removeEventListener('keydown', this.key, true);
  }
}

const views = new WeakMap<EditorView, ReviewView>();

/** The proposal diff as an editor extension. */
export const ProposalDiff = Extension.create<ReviewOptions>({
  name: 'proposalDiff',
  addOptions: () => ({ decide: async () => ({ ok: false, step: null, stale: [] }), onError: () => undefined, barHost: () => null }),
  addProseMirrorPlugins() {
    const plugin = proposalPlugin(this.options);
    const spec = plugin.spec.view!;
    plugin.spec.view = (view) => {
      const v = spec(view) as ReviewView;
      views.set(view, v);
      return v;
    };
    return [plugin];
  },
});

/** Shows a proposal in the page, or none. A proposal it already shows keeps your place and anything you just decided. */
export function showReview(editor: Editor, review: Review | null): void {
  if (editor.isDestroyed) return;
  const s = proposalKey.getState(editor.state);
  if (!s) return;
  if (s.review && review && s.review.id === review.id) {
    const was = new Map(s.review.hunks.map((h) => [h.id, h.state]));
    if (review.hunks.some((h) => h.state === 'pending' && was.get(h.id) !== 'pending')) views.get(editor.view)?.expectUndo();
  }
  editor.view.dispatch(editor.state.tr.setMeta(proposalKey, { review } satisfies Meta).setMeta('addToHistory', false));
}

/** An undo of a review step is on its way: what it brings back fades in and the page glides around it. */
export function expectReviewUndo(editor: Editor): void {
  if (!editor.isDestroyed) views.get(editor.view)?.expectUndo();
}

/** Scrolls to a hunk (the first one waiting, when none is named) and makes it current. */
export function focusHunk(editor: Editor, id?: number): boolean {
  const s = proposalKey.getState(editor.state), v = views.get(editor.view);
  if (!s?.review || !v) return false;
  const open = s.shown.filter((x) => x.mode === 'pending' || x.mode === 'stale').map((x) => x.id);
  const to = id !== undefined && open.includes(id) ? id : open[0];
  if (to === undefined) return false;
  v.focus(to);
  return true;
}

/** Accepts or rejects a proposal's hunks from outside the page (a keyboard shortcut, a native button). */
export function decideHunks(editor: Editor, decision: Decision, ids?: number[]): void {
  const s = proposalKey.getState(editor.state), v = views.get(editor.view);
  if (!s?.review || !v) return;
  v.decide(decision, ids ?? s.shown.filter((x) => x.mode === 'pending' || (decision === 'reject' && x.mode === 'stale')).map((x) => x.id)).catch(() => undefined);
}

/** The hunks the page shows now, for tests and the apps: each one's id and how it shows. */
export const shownHunks = (state: EditorState): Shown[] => proposalKey.getState(state)?.shown ?? [];
