// The @ picker in the yoji Agent composer: typing @ lists your tasks and documents, and the one you pick goes in as a
// chip, "@Title", that Backspace deletes whole and that is sent as <@task:id|Title> or <@doc:id|Title>
// (src/shared/agentMentions.ts), so the agent reads that task or document with the message. A task or document that's
// already in the message, as a chip or as the panel's context chip, is marked Added and isn't added twice.
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject, type SetStateAction } from 'react';
import { alreadyIn, dropQuery, fromMentionIds, insertMention, mentionChips, mentionLabel, mentionMatches, mentionQuery, mentionRuns, padMentions, paddedAt, pickerKey, pickOrder, sentMentionRuns, unpadMentions, unpaddedAt, withMentionIds, PAD_END, PAD_START, type Mention, type PickGroups, type PickItem } from '../../shared/agentMentions';
import type { AgentContext } from '../../shared/agentClient';
import { useT } from '../../shared/i18n/react';
import type { Status } from '../../shared/types';
import { useModel } from './data';
import { useDocuments } from './documentsData';
import { I, StatusIcon } from './icons';
import './AgentMentions.css';

export const docIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M8.3 1.8H4a1.4 1.4 0 0 0-1.4 1.4v7.6A1.4 1.4 0 0 0 4 12.2h6a1.4 1.4 0 0 0 1.4-1.4V4.9L8.3 1.8Z M8 2v3h3 M5 7.5h4 M5 9.5h3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export interface Mentions {
  picked: Mention[];
  query: { start: number; q: string } | null;
  /** The picker is showing. */
  open: boolean;
  groups: PickGroups;
  rows: PickItem[];
  at: number;
  setAt: (i: number) => void;
  choose: (item: PickItem) => void;
  /** Call from the field's onChange with its new value and caret. */
  watch: (value: string, caret: number) => void;
  /** Call first in the field's onKeyDown; true when the picker or a chip took the key (arrows step over a chip whole). */
  onKey: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** The field's onCopy, onCut and onDragStart: what leaves the field has no pads. */
  onClip: (e: ClipboardEvent<HTMLTextAreaElement> | DragEvent<HTMLTextAreaElement>) => void;
  /** The text to send: chips as tokens, the rest through `rest` (the # chips). */
  encode: (text: string, rest?: (s: string) => string) => string;
  /** Sent text going back into the box: its chips come back. Returns the text to put there. */
  restore: (text: string) => string;
  /** After a send: forget the chips. */
  clear: () => void;
  /** The field's text: the draft with each chip in its pads. */
  text: string;
  /** Sets the field's text (or the draft's: pads or not, the draft keeps it without them). */
  setText: (v: SetStateAction<string>) => void;
}

const EMPTY: PickGroups = { tasks: [], docs: [] };

/**
 * The @ picker and chips for the yoji Agent composer. `stored` is the draft's text and `setStored` keeps it; the field
 * shows `text`, the same text with each chip in its pads (padMentions), and its edits go through `setText`, which
 * keeps the draft without them. Offsets here are the field's. `context` is the context chip, if it's still on.
 */
export function useMentions(box: RefObject<HTMLTextAreaElement | null>, stored: string, setStored: (v: SetStateAction<string>) => void, context: AgentContext | null): Mentions {
  const m = useModel(), docs = useDocuments();
  const [picked, setPicked] = useState<Mention[]>([]);
  const [query, setQuery] = useState<{ start: number; q: string } | null>(null);
  const [closed, setClosed] = useState<number | null>(null);
  const [at, setAt] = useState(0);
  const autoSpace = useRef<number | null>(null);
  /** Where the caret goes once the field shows an edit that took a chip's pads away (a chip typed into, a paste). */
  const fix = useRef<number | null>(null);
  const text = padMentions(stored, picked);
  const setText = (v: SetStateAction<string>) => setStored((cur) => unpadMentions(typeof v === 'function' ? v(padMentions(cur, picked)) : v));
  useLayoutEffect(() => {
    const el = box.current, c = fix.current;
    fix.current = null;
    if (el && c !== null && el.value === text) el.setSelectionRange(c, c);
  }, [text]);
  const live = query && closed !== query.start ? query : null;
  const groups = live ? mentionMatches({
    tasks: m.tasks.map((t) => ({ id: t._id, num: t.num, title: t.title, status: t.status, updatedAt: t.updatedAt })),
    docs: docs.documents.map((d) => ({ id: d._id, title: d.title, updatedAt: d.updatedAt, where: whereOf(d, docs.documents, docs.folders) })),
  }, live.q, (x) => alreadyIn(x, text, picked, context)) : EMPTY;
  const rows = pickOrder(groups);
  const open = !!live && (rows.length > 0 || !/\s/.test(live.q));
  const shown = Math.min(at, Math.max(rows.length - 1, 0));
  const place = (el: HTMLTextAreaElement, caret: number) => requestAnimationFrame(() => (el.focus(), el.setSelectionRange(caret, caret)));
  /** Replaces the field's range with the browser's own edit, so Undo puts back what it took, pads and all. */
  const cut = (el: HTMLTextAreaElement, start: number, end: number) => {
    el.setSelectionRange(start, end);
    if (!document.execCommand?.('delete')) setText(el.value.slice(0, start) + el.value.slice(end));
    setQuery(null);
  };
  const choose = (item: PickItem) => {
    const el = box.current;
    if (!live || !el) return;
    setQuery(null);
    const plain = unpadMentions(text), from = { start: unpaddedAt(text, live.start) }, to = unpaddedAt(text, el.selectionEnd);
    if (item.added) {
      const r = dropQuery(plain, from, to);
      autoSpace.current = null;
      setText(r.text);
      return place(el, paddedAt(r.text, picked, r.caret));
    }
    const r = insertMention(plain, from, to, { kind: item.kind, id: item.id, label: mentionLabel(item.title) }, picked);
    const next = [...picked.filter((x) => !(x.kind === r.mention.kind && x.id === r.mention.id) && x.label !== r.mention.label), r.mention];
    autoSpace.current = r.spaced === null ? null : paddedAt(r.text, next, r.spaced);
    setText(r.text);
    setPicked(next);
    place(el, paddedAt(r.text, next, r.caret));
  };
  const watch = (value: string, caret: number) => {
    const plain = unpadMentions(value), field = padMentions(plain, picked), at = paddedAt(plain, picked, unpaddedAt(value, caret));
    if (field !== value) fix.current = at;
    const q = mentionQuery(field, at, picked);
    if (!q || q.start !== query?.start) setClosed(null);
    if (!q || q.start !== query?.start || q.q !== query.q) setAt(0);
    setQuery(q);
  };
  /** A caret that lands inside a chip (a click, the up and down arrows) goes to its nearer edge: a chip is one piece. */
  const snap = useRef<() => void>(() => undefined);
  snap.current = () => {
    const el = box.current;
    if (!el || document.activeElement !== el || el.selectionStart !== el.selectionEnd) return;
    const c = el.selectionStart, chip = mentionChips(el.value, picked).find((x) => x.start < c && c < x.end);
    if (chip) el.setSelectionRange(...((c - chip.start <= chip.end - c ? [chip.start, chip.start] : [chip.end, chip.end]) as [number, number]));
  };
  useEffect(() => {
    const on = () => snap.current();
    document.addEventListener('selectionchange', on);
    return () => document.removeEventListener('selectionchange', on);
  }, []);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const el = e.currentTarget, spaced = autoSpace.current;
    autoSpace.current = null;
    if (e.nativeEvent.isComposing) return false;
    if (e.key === ' ' && spaced === el.selectionStart && spaced === el.selectionEnd) {
      e.preventDefault();
      return true;
    }
    if (open && live) {
      const act = pickerKey(e, shown, rows.length);
      if (act) {
        e.preventDefault();
        e.stopPropagation();
        if (act.kind === 'close') setClosed(live.start);
        else if (act.kind === 'move') setAt(act.at);
        else choose(rows[act.at]!);
        return true;
      }
    }
    if (e.metaKey || e.altKey || e.ctrlKey) return false;
    const chips = mentionChips(el.value, picked);
    if ((e.key === 'Backspace' || e.key === 'Delete') && el.selectionStart === el.selectionEnd) {
      const c = el.selectionStart, chip = e.key === 'Backspace' ? chips.find((x) => x.start < c && c <= x.end) : chips.find((x) => x.start <= c && c < x.end);
      if (!chip) return false;
      e.preventDefault();
      cut(el, chip.start, chip.end);
      return true;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const back = el.selectionDirection === 'backward', anchor = back ? el.selectionEnd : el.selectionStart, focus = back ? el.selectionStart : el.selectionEnd;
      if (!e.shiftKey && anchor !== focus) return false;
      const chip = e.key === 'ArrowLeft' ? chips.find((x) => x.start < focus && focus <= x.end) : chips.find((x) => x.start <= focus && focus < x.end);
      if (!chip) return false;
      e.preventDefault();
      const to = e.key === 'ArrowLeft' ? chip.start : chip.end;
      if (!e.shiftKey) el.setSelectionRange(to, to);
      else el.setSelectionRange(Math.min(anchor, to), Math.max(anchor, to), to < anchor ? 'backward' : 'forward');
      return true;
    }
    return false;
  };
  /** Copy, cut and drag out of the field: the text without its pads. */
  const onClip = (e: ClipboardEvent<HTMLTextAreaElement> | DragEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget, part = el.value.slice(el.selectionStart, el.selectionEnd);
    if (part === unpadMentions(part)) return;
    const data = 'clipboardData' in e ? e.clipboardData : e.dataTransfer;
    if ('clipboardData' in e) e.preventDefault();
    data.setData('text/plain', unpadMentions(part));
    if (e.type === 'cut') cut(el, el.selectionStart, el.selectionEnd);
  };
  return {
    picked, query: live, open, groups, rows, at: shown, setAt, choose, watch, onKey, onClip, text, setText,
    encode: (t, rest = (s) => s) => {
      if (!mentionChips(t, picked).length) return rest(unpadMentions(t));
      return unpadMentions(mentionRuns(t, picked).map((r) => (r.mention ? withMentionIds(r.text, [r.mention]) : rest(unpadMentions(r.text)))).join(''));
    },
    restore: (t) => {
      const back = fromMentionIds(t);
      if (back.picked.length) setPicked((cur) => [...cur.filter((x) => !back.picked.some((p) => (p.kind === x.kind && p.id === x.id) || p.label === x.label)), ...back.picked]);
      return back.text;
    },
    clear: () => (setPicked([]), setQuery(null), setClosed(null)),
  };
}

/** Where a document sits, for its row: its parent page or its folder. */
function whereOf(d: { parentId?: string; folderId?: string }, all: readonly { _id: string; title: string }[], folders: readonly { _id: string; name: string }[]): string | undefined {
  if (d.parentId) return all.find((x) => x._id === d.parentId)?.title || undefined;
  if (d.folderId) return folders.find((f) => f._id === d.folderId)?.name;
  return undefined;
}

/** The popover over the composer: Tasks, then Documents. Hover highlights a row and a press takes it; the keys are useMentions'. */
export function MentionPicker({ ments }: { ments: Mentions }): ReactElement | null {
  const t = useT();
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current?.querySelector('.opt.on')?.scrollIntoView({ block: 'nearest' });
  }, [ments.at, ments.query?.q, ments.open]);
  if (!ments.open || !ments.query) return null;
  const { groups } = ments;
  const row = (item: PickItem, i: number) => (
    <button
      key={item.kind + item.id}
      id={`ym-opt-${i}`}
      type="button"
      role="option"
      aria-selected={i === ments.at}
      className={`opt ${i === ments.at ? 'on' : ''} ${item.added ? 'added' : ''}`}
      title={item.title}
      onMouseMove={() => ments.at !== i && ments.setAt(i)}
      onMouseDown={(e) => (e.preventDefault(), ments.choose(item))}
    >
      <span className="ic">{item.kind === 'task' ? <StatusIcon s={item.status as Status} /> : docIcon}</span>
      <span className="lab">{item.title}</span>
      {item.added ? <span className="add">{I.check}{t('agents.mentions.added')}</span> : item.sub ? <span className="sub">{item.sub}</span> : null}
    </button>
  );
  const empty = !ments.rows.length;
  return (
    <div className="pop ym-pick" role="listbox" aria-label={t('agents.mentions.title')} aria-activedescendant={empty ? undefined : `ym-opt-${ments.at}`} onMouseDown={(e) => e.preventDefault()}>
      <div className="ym-list" ref={list}>
        {groups.tasks.length ? <div className="ym-head" role="presentation">{ments.query.q ? t('agents.mentions.tasks') : t('agents.mentions.recentTasks')}</div> : null}
        {groups.tasks.map((item, i) => row(item, i))}
        {groups.docs.length ? <div className="ym-head" role="presentation">{ments.query.q ? t('agents.mentions.docs') : t('agents.mentions.recentDocs')}</div> : null}
        {groups.docs.map((item, i) => row(item, groups.tasks.length + i))}
        {empty ? <div className="ym-note" role="status">{ments.query.q ? t('agents.mentions.none', { query: ments.query.q }) : t('agents.mentions.empty')}</div> : null}
      </div>
      <div className="ym-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd>{t('agents.mentions.move')}</span>
        <span><kbd>↵</kbd>{t('agents.mentions.add')}</span>
        <span><kbd>esc</kbd>{t('agents.mentions.close')}</span>
      </div>
    </div>
  );
}

/**
 * A chip's inside, the same in the composer and in a sent message: the task or document mark painted over its @, then
 * its words. In the composer the chip's pads (padMentions) come first and last, drawn as the field holds them, so the
 * pill takes its room from them; a sent chip gets the same room from its padding.
 */
const chipBody = (m: Mention, field = ''): ReactNode => (
  <>
    {field.startsWith(PAD_START) ? <span className="ym-pad">{PAD_START}</span> : null}
    <span className="ym-at" aria-hidden="true">@</span>
    {m.label}
    {field.endsWith(PAD_END) ? <span className="ym-pad">{PAD_END}</span> : null}
  </>
);

/** A composer's text as the layer under it draws it: each @ chip as a pill, the rest through `plain`. */
export function mentionChipRuns(text: string, picked: readonly Mention[], plain: (text: string) => ReactNode): ReactNode[] {
  return mentionRuns(text, picked).map((r, i) => (r.mention ? (
    <span key={`${r.mention.kind}:${r.mention.id}`} className={`ym-chip ${r.mention.kind}`}>{chipBody(r.mention, r.text)}</span>
  ) : <span key={i}>{plain(r.text)}</span>));
}

/**
 * A sent message's text with each @ chip where it was typed, drawn exactly as the composer draws it (the same pill, the
 * mark over its @, the same words); a press or Enter opens its task or document. `plain` draws the rest.
 */
export function withMentionChips(text: string, plain: (text: string) => ReactNode, open: (m: Mention) => void): ReactNode {
  const runs = sentMentionRuns(text);
  if (runs.length === 1 && !runs[0]!.mention) return plain(text);
  return runs.map((r, i) => {
    const m = r.mention;
    if (!m) return <span key={i}>{plain(r.text)}</span>;
    const go = (e: { stopPropagation: () => void }) => (e.stopPropagation(), open(m));
    return (
      <span key={i} role="link" tabIndex={0} className={`ym-chip ${m.kind} sent`} title={m.label} onClick={go} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), go(e))}>
        {chipBody(m)}
      </span>
    );
  });
}
