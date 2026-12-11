// Tasks and documents named in a yoji Agent message. Typing @ in the composer opens a picker of your tasks and
// documents; the one you pick sits in the text as a chip, "@Title", that Backspace deletes whole. A sent message keeps
// each chip as <@task:id|Title> or <@doc:id|Title>, so the agent gets that exact task or document, its bubble draws the
// chips again, and Edit or Try again put them back in the box. The panel's context chip (the task or document you have
// open) and the chips in the text make one list of what the agent reads with the message, each of them once.
import type { AgentContext } from './agent';

export type MentionKind = 'task' | 'doc';
/** A task or document named in a message: its id and the words its chip shows. */
export interface Mention { kind: MentionKind; id: string; label: string }

/** The longest chip label: a longer title ends in an ellipsis, so a chip never runs across the whole box. */
export const LABEL_MAX = 40;
/** The most tasks and documents one message sends in full; more are still named, and the agent can read them. */
export const ATTACH_MAX = 6;

const TOKEN = /<@(task|doc):([^|>\s]+)\|([^>\n]*)>/g;
const WORD = /[\p{L}\p{N}]/u;
/** An @ being typed: at the start or after a space or "(", then up to 48 characters on one line, ending at the caret. */
const QUERY = /(^|[\s(])@((?:[^\s@<>|][^@<>|\n]{0,47})?)$/u;

/** Whether two mentions name the same task or document. */
export const sameMention = (a: Pick<Mention, 'kind' | 'id'>, b: Pick<Mention, 'kind' | 'id'>) => a.kind === b.kind && a.id === b.id;

/** A title as a chip's words: one line, without the characters a sent chip uses, cut with an ellipsis past `max`. */
export function mentionLabel(title: string, max = LABEL_MAX): string {
  const s = title.replace(/[<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^@+/, '') || 'Untitled';
  if ([...s].length <= max) return s;
  return [...s].slice(0, max - 1).join('').trimEnd() + '…';
}

/** The @ being typed before the caret: where it starts and what follows it, or null. The @ of a chip already in `picked` isn't one. */
export function mentionQuery(text: string, caret: number, picked: readonly Mention[] = []): { start: number; q: string } | null {
  const m = QUERY.exec(text.slice(0, caret));
  if (!m) return null;
  const q = m[2]!, start = caret - q.length - 1;
  if (/\s{2}$/.test(q) || isPad(text[start - 1]) || mentionChips(text, picked).some((c) => c.start === start || (c.start + 1 === start && text[c.start] === PAD_START))) return null;
  return { start, q };
}

/**
 * Where each picked chip sits in the text: "@label" after the start, a space or "(", and not run on into a longer word.
 * In the Mac composer's field a chip also has its pads around it (padMentions), and its range takes them in.
 */
export function mentionChips(text: string, picked: readonly Mention[]): { start: number; end: number; mention: Mention }[] {
  if (!picked.length) return [];
  const longest = [...picked].sort((a, b) => b.label.length - a.label.length);
  const out: { start: number; end: number; mention: Mention }[] = [];
  for (let i = text.indexOf('@'); i !== -1; i = text.indexOf('@', i + 1)) {
    const start = text[i - 1] === PAD_START ? i - 1 : i;
    if (start > 0 && (!/[\s(]/.test(text[start - 1]!) || isPad(text[start - 1]))) continue;
    const rest = text.slice(i + 1);
    const m = longest.find((p) => rest.startsWith(p.label) && !(WORD.test(p.label[p.label.length - 1] ?? '') && WORD.test(rest[p.label.length + (rest[p.label.length] === PAD_END ? 1 : 0)] ?? '')));
    if (!m) continue;
    const end = i + 1 + m.label.length;
    out.push({ start, end: text[end] === PAD_END ? end + 1 : end, mention: m });
    i += m.label.length;
  }
  return out;
}

/**
 * The Mac composer's field holds each chip as PAD_START "@label" PAD_END: two fixed-width spaces that give the drawn
 * pill room on each side and its mark room before the words, while the field's own caret stays where the drawn text
 * is. The first one never breaks from the @. The pads live only in the field: the draft, what's sent and what's copied
 * are the text without them (unpadMentions).
 */
export const PAD_START = '\u2007';
export const PAD_END = '\u2004';
const PADS = /[\u2007\u2004]/g;
const isPad = (ch: string | undefined): boolean => ch === PAD_START || ch === PAD_END;

/** The field's text without its pads: the text the draft keeps and the message sends. */
export const unpadMentions = (field: string): string => field.replace(PADS, '');

/** The text as the composer's field holds it: each chip in its pads. */
export function padMentions(text: string, picked: readonly Mention[]): string {
  const plain = unpadMentions(text);
  let out = '', at = 0;
  for (const chip of mentionChips(plain, picked)) {
    out += plain.slice(at, chip.start) + PAD_START + plain.slice(chip.start, chip.end) + PAD_END;
    at = chip.end;
  }
  return out + plain.slice(at);
}

/** Where offset `i` of the padded field falls in its text without pads. */
export const unpaddedAt = (field: string, i: number): number => i - (field.slice(0, i).match(PADS)?.length ?? 0);

/** Where offset `i` of `text` (without pads) falls in its padded field; a caret at a chip's edge stays outside its pads. */
export function paddedAt(text: string, picked: readonly Mention[], i: number): number {
  let at = i;
  for (const chip of mentionChips(unpadMentions(text), picked)) at += (i > chip.start ? 1 : 0) + (i >= chip.end ? 1 : 0);
  return at;
}

/** The text cut into plain runs and chips, for the layer drawn under the composer's text. */
export function mentionRuns(text: string, picked: readonly Mention[]): { text: string; mention?: Mention }[] {
  const out: { text: string; mention?: Mention }[] = [];
  let at = 0;
  for (const chip of mentionChips(text, picked)) {
    if (chip.start > at) out.push({ text: text.slice(at, chip.start) });
    out.push({ text: text.slice(chip.start, chip.end), mention: chip.mention });
    at = chip.end;
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at) });
  return out;
}

/** The chip Backspace at `caret` deletes whole: one that ends at the caret or has the caret inside it. */
export function mentionAt(text: string, caret: number, picked: readonly Mention[]): { start: number; end: number } | null {
  const chip = mentionChips(text, picked).find((c) => c.start < caret && caret <= c.end);
  return chip ? { start: chip.start, end: chip.end } : null;
}

/**
 * A field that reports only its new text (the phone's): when `next` is `prev` with one character deleted inside or at
 * the end of a chip, the text with that whole chip gone and the caret where it was. Null for any other change.
 */
export function mentionDeleted(prev: string, next: string, picked: readonly Mention[]): { text: string; caret: number } | null {
  if (next.length !== prev.length - 1) return null;
  let i = 0;
  while (i < next.length && next[i] === prev[i]) i++;
  if (prev.slice(i + 1) !== next.slice(i)) return null;
  const chip = mentionChips(prev, picked).find((c) => c.start <= i && i < c.end);
  return chip ? { text: prev.slice(0, chip.start) + prev.slice(chip.end), caret: chip.start } : null;
}

/**
 * Picking `m` for the @ typed at `query`: the "@query" becomes "@label" and a space, unless one follows already.
 * `label` is the label the chip got (made unique among the chips already picked), `spaced` where the added space ends.
 */
export function insertMention(text: string, query: { start: number }, caretEnd: number, m: Mention, picked: readonly Mention[]): { text: string; caret: number; mention: Mention; spaced: number | null } {
  const before = text.slice(0, query.start), after = text.slice(Math.max(query.start, caretEnd));
  const taken = (label: string) => picked.some((p) => !sameMention(p, m) && p.label === label);
  let mention = m;
  for (let n = 2; taken(mention.label); n++) mention = { ...m, label: mentionLabel(m.label, LABEL_MAX - 4) + ' (' + n + ')' };
  const word = '@' + mention.label, insert = /^\s/.test(after) ? word : word + ' ';
  const caret = before.length + insert.length;
  return { text: before + insert + after, caret, mention, spaced: insert === word ? null : caret };
}

/** Picking a task or document that's already in the message: the "@query" goes and nothing is added. */
export function dropQuery(text: string, query: { start: number }, caretEnd: number): { text: string; caret: number } {
  const after = text.slice(Math.max(query.start, caretEnd));
  let before = text.slice(0, query.start);
  if (/ $/.test(before) && (!after || /^\s/.test(after))) before = before.slice(0, -1);
  return { text: before + after, caret: before.length };
}

/** The text to send: each chip as <@task:id|label> or <@doc:id|label>. */
export function withMentionIds(text: string, picked: readonly Mention[]): string {
  let out = '', at = 0;
  for (const chip of mentionChips(text, picked)) {
    out += text.slice(at, chip.start) + '<@' + chip.mention.kind + ':' + chip.mention.id + '|' + chip.mention.label + '>';
    at = chip.end;
  }
  return out + text.slice(at);
}

/** A sent text back in a composer (Edit, Try again, a send that didn't go): each chip back as "@label". */
export function fromMentionIds(text: string): { text: string; picked: Mention[] } {
  const picked: Mention[] = [];
  const plain = text.replace(TOKEN, (_whole, kind: MentionKind, id: string, label: string) => {
    const m = { kind, id, label: label || 'Untitled' };
    if (!picked.some((p) => sameMention(p, m))) picked.push(m);
    return '@' + m.label;
  });
  return { text: plain, picked };
}

/** A sent text cut into plain runs and chips, for a chat bubble. */
export function sentMentionRuns(text: string): { text: string; mention?: Mention }[] {
  const out: { text: string; mention?: Mention }[] = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index! > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: '@' + (m[3] || 'Untitled'), mention: { kind: m[1] as MentionKind, id: m[2]!, label: m[3] || 'Untitled' } });
    at = m.index! + m[0].length;
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at) });
  return out;
}

/** The tasks and documents a sent text names, each once, in order. */
export function mentionsIn(text: string): Mention[] {
  return fromMentionIds(text).picked;
}

/** A sent text with its chips as plain "@label", for a chat title or anywhere the ids mean nothing. */
export const plainMentions = (text: string): string => fromMentionIds(text).text;

/** The context chip as a mention, when it names one task or one document. */
export function contextMention(context: AgentContext | null | undefined): Mention | null {
  const id = context?.ids?.[0];
  if (!context || !id || context.ids!.length !== 1) return null;
  if (context.kind === 'doc') return { kind: 'doc', id, label: context.label };
  if (context.kind === 'task') return { kind: 'task', id, label: context.label };
  return null;
}

/** What a message gives the agent to read: the context chip's task or document first, then each chip in the text, each once. */
export function contextRefs(context: AgentContext | null | undefined, text: string): Mention[] {
  const out: Mention[] = [];
  for (const m of [contextMention(context), ...mentionsIn(text)]) if (m && !out.some((x) => sameMention(x, m))) out.push(m);
  return out;
}

/** Whether `m` is already in the message: a chip in its text or the context chip. */
export function alreadyIn(m: Pick<Mention, 'kind' | 'id'>, text: string, picked: readonly Mention[], context: AgentContext | null | undefined): boolean {
  const c = contextMention(context);
  if (c && sameMention(c, m)) return true;
  return mentionChips(text, picked).some((chip) => sameMention(chip.mention, m));
}

// The picker.

export interface PickTask { id: string; num: number; title: string; status: string; updatedAt: number }
export interface PickDoc { id: string; title: string; updatedAt: number; where?: string }
/** One row: a task (its YJ-n as `sub`) or a document (its folder as `sub`); `added` when it's already in the message. */
export interface PickItem { kind: MentionKind; id: string; title: string; sub?: string; status?: string; added: boolean }
export interface PickGroups { tasks: PickItem[]; docs: PickItem[] }

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const finished = (status: string) => status === 'done' || status === 'canceled';

/**
 * How well `word` matches `text`, higher is better, or -1. The start of the text beats the start of a word, which
 * beats anywhere inside one, which beats its letters in order with gaps (each gap costs a little).
 */
export function fuzzyScore(word: string, text: string): number {
  const w = fold(word), t = fold(text);
  if (!w) return 0;
  if (t.startsWith(w)) return 100;
  const at = t.indexOf(w);
  if (at > 0 && !WORD.test(t[at - 1]!)) return 80;
  if (at > 0) return 60;
  let i = 0, gaps = 0, run = false, starts = 0;
  for (let j = 0; j < t.length && i < w.length; j++) {
    if (t[j] === w[i]) {
      if (!run && i > 0) gaps++;
      if (j === 0 || !WORD.test(t[j - 1]!)) starts++;
      i++;
      run = true;
    } else run = false;
  }
  if (i < w.length || w.length < 2) return -1;
  return Math.max(1, 40 + starts * 4 - gaps * 6);
}

/** The score of a whole query: every word must match. */
function scoreOf(q: string, text: string): number {
  const words = q.trim().split(/\s+/).filter(Boolean);
  let total = 0;
  for (const w of words) {
    const s = fuzzyScore(w, text);
    if (s < 0) return -1;
    total += s;
  }
  return total;
}

/**
 * What "@query" lists, grouped: tasks, then documents, at most `limit` of each. With nothing typed yet, the open tasks
 * and the documents you touched last, newest first. Typed, the best matches first (a YJ-n or its number exactly comes
 * first), finished tasks after open ones, newest first between equals.
 */
export function mentionMatches(src: { tasks: readonly PickTask[]; docs: readonly PickDoc[] }, query: string, added: (m: Pick<Mention, 'kind' | 'id'>) => boolean, limit = 5): PickGroups {
  const q = query.trim();
  const id = /^(?:yj-?)?(\d+)$/i.exec(q)?.[1];
  const tasks = src.tasks
    .flatMap((t) => {
      if (!q) return finished(t.status) ? [] : [{ t, s: 0 }];
      const s = id && t.num === Number(id) ? 10_000 : scoreOf(q, 'YJ-' + t.num + ' ' + t.title);
      return s < 0 ? [] : [{ t, s: s - (finished(t.status) ? 1000 : 0) }];
    })
    .sort((a, b) => b.s - a.s || b.t.updatedAt - a.t.updatedAt)
    .slice(0, q ? limit : Math.min(limit, 4))
    .map(({ t }): PickItem => ({ kind: 'task', id: t.id, title: t.title || 'Untitled', sub: 'YJ-' + t.num, status: t.status, added: added({ kind: 'task', id: t.id }) }));
  const docs = src.docs
    .map((d) => ({ d, s: q ? scoreOf(q, d.title || 'Untitled') : 0 }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || b.d.updatedAt - a.d.updatedAt)
    .slice(0, q ? limit : Math.min(limit, 4))
    .map(({ d }): PickItem => ({ kind: 'doc', id: d.id, title: d.title || 'Untitled', ...(d.where ? { sub: d.where } : {}), added: added({ kind: 'doc', id: d.id }) }));
  return { tasks, docs };
}

/** The rows in keyboard order. */
export const pickOrder = (g: PickGroups): PickItem[] => [...g.tasks, ...g.docs];

/** A key in the composer while the picker is open, as the picker reads it. */
export interface PickKey { key: string; shiftKey?: boolean; metaKey?: boolean; altKey?: boolean; ctrlKey?: boolean; isComposing?: boolean }
export type PickAction = { kind: 'move'; at: number } | { kind: 'take'; at: number } | { kind: 'close' };

/**
 * The picker's keys: ↑ ↓ (and ⌃P ⌃N) move through the rows, wrapping, Enter or Tab take the highlighted one, Esc
 * closes it. Null leaves the key to the composer: typing, ← →, ⌘ shortcuts, Enter with nothing listed.
 */
export function pickerKey(e: PickKey, at: number, count: number): PickAction | null {
  if (e.isComposing) return null;
  if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) return { kind: 'close' };
  if (e.metaKey || e.altKey) return null;
  const down = (e.key === 'ArrowDown' && !e.ctrlKey) || (e.ctrlKey && e.key.toLowerCase() === 'n');
  const up = (e.key === 'ArrowUp' && !e.ctrlKey) || (e.ctrlKey && e.key.toLowerCase() === 'p');
  if (e.shiftKey && (down || up)) return null;
  if (!count) return null;
  if (down) return { kind: 'move', at: (at + 1) % count };
  if (up) return { kind: 'move', at: (at - 1 + count) % count };
  if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.ctrlKey) return { kind: 'take', at: Math.min(Math.max(at, 0), count - 1) };
  return null;
}
