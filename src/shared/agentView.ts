// How a yoji Agent reply shows its work, shared by the Mac panel and the phone sheet:
// while it works, each step is a compact row (an icon, what it did in plain words, what came of it) with a live
// Thinking row last; once it answers, the rows fold into one "Worked for 8 seconds" line you can open again.
// Reads come from the reply's `steps`, changes and drafts from its cards, in the order they happened.
// Also the empty chat's suggested asks, each one a thing yoji's own tools do.

import { cardBrief, docCard, type AgentCard, type AgentContext, type AgentMessage } from './agentClient';
import type { AgentSend } from './agentOutbox';
import type { StoredFile } from './uploads';
import { t, type Key } from './i18n';

export type StepIcon = 'search' | 'read' | 'inbox' | 'doc' | 'change' | 'create' | 'propose' | 'delete' | 'draft' | 'day';

/** One step: `verb` is what it did ("Found"), `detail` what came of it ("YJ-27, YJ-28"). `empty` found nothing. */
export interface StepRow { key: string; icon: StepIcon; verb: string; detail: string; empty?: boolean }

/** The read tools' names in plain words, for a step the server could only name by its tool. */
const TOOL_WORDS: Record<string, [StepIcon, Key]> = {
  findTasks: ['search', 'agents.panel.step.searchedTasks'],
  getTask: ['read', 'agents.panel.step.readTask'],
  listProjects: ['read', 'agents.panel.step.readProjects'],
  listLabels: ['read', 'agents.panel.step.readLabels'],
  listPlaybooks: ['read', 'agents.panel.step.readPlaybooks'],
  inbox: ['inbox', 'agents.panel.step.readInbox'],
  getItem: ['inbox', 'agents.panel.step.readItem'],
  searchDocs: ['doc', 'agents.panel.step.searchedDocs'],
  readDoc: ['doc', 'agents.panel.step.readDoc'],
};

/** A read step as the server words it ("Found YJ-27, YJ-28", "Read 3 Inbox items"), split into a row. */
export function stepRow(text: string, key = text): StepRow {
  const said = text.trim();
  let m: RegExpExecArray | null;
  if ((m = /^Ran (\w+)$/.exec(said))) {
    const [icon, verb] = TOOL_WORDS[m[1]!] ?? ['read', 'agents.panel.step.read'];
    return { key, icon, verb: t(verb), detail: '' };
  }
  if (said === 'Searched tasks, no matches') return { key, icon: 'search', verb: t('agents.panel.step.searchedTasks'), detail: t('agents.panel.step.noMatches'), empty: true };
  if (said === 'Read the Inbox, nothing matched') return { key, icon: 'inbox', verb: t('agents.panel.step.readInbox'), detail: t('agents.panel.step.nothingMatched'), empty: true };
  if ((m = /^Found (.+)$/.exec(said))) return { key, icon: 'search', verb: t('agents.panel.step.found'), detail: m[1]! };
  if ((m = /^Searched the docs for (.+)$/.exec(said))) return { key, icon: 'doc', verb: t('agents.panel.step.searchedDocsFor'), detail: m[1]! };
  if ((m = /^Searched the web for (.+)$/.exec(said))) return { key, icon: 'search', verb: t('agents.panel.step.searchedWebFor'), detail: m[1]! };
  if ((m = /^Couldn’t read (.+)$/.exec(said))) return { key, icon: 'read', verb: t('agents.panel.step.couldntRead'), detail: m[1]!, empty: true };
  if ((m = /^Read (\d+) Inbox items?$/.exec(said))) return { key, icon: 'inbox', verb: t('agents.panel.step.readInbox'), detail: t('agents.panel.step.items', { count: Number(m[1]) }) };
  if ((m = /^Read (.+?)’s (message|Asana task)$/.exec(said))) return { key, icon: 'inbox', verb: t('agents.panel.step.readOf', { name: m[1]! }), detail: t(m[2] === 'message' ? 'agents.panel.step.message' : 'agents.panel.step.asanaTask') };
  if ((m = /^Read (.+)$/.exec(said))) return { key, icon: /^(skills|identity|trail)\/|\.md$/.test(m[1]!) ? 'doc' : 'read', verb: t('agents.panel.step.read'), detail: m[1]! };
  return { key, icon: 'read', verb: said, detail: '' };
}

/** A card as a step: what the agent changed, proposed or drafted, worded like yoji's own edits. */
export function cardStep(card: AgentCard): StepRow {
  const key = `card:${card.id}`;
  if (card.draft) return card.kind === 'reply' ? { key, icon: 'draft', verb: t('agents.panel.step.draftedReply'), detail: t('agents.panel.step.to', { name: card.draft.to }) } : { key, icon: 'draft', verb: t('agents.panel.step.wroteQuestion'), detail: t('agents.panel.step.for', { name: card.draft.to }) };
  const tasks = card.lines.filter((l) => !l.sub).length, n = t(docCard(card) ? 'agents.change.documents' : 'agents.change.tasks', { count: tasks });
  if (card.kind === 'delete') return card.state === 'applied' ? { key, icon: 'delete', verb: t('agents.panel.step.deleted'), detail: n } : { key, icon: 'delete', verb: t('agents.panel.step.askedDelete'), detail: n };
  const brief = cardBrief(card);
  if (card.state === 'proposed' || card.state === 'discarded') return { key, icon: 'propose', verb: t('agents.panel.step.proposed'), detail: brief };
  const creates = card.lines.filter((l) => l.plus && !l.sub).length;
  return creates && creates === tasks ? { key, icon: 'create', verb: t('agents.panel.step.created'), detail: brief } : { key, icon: 'change', verb: t('agents.panel.step.changed'), detail: brief };
}

/**
 * Every step in the order it happened: each card sits after the reads that came before it (`after`, how many steps
 * it followed). A card saved before `after` was recorded goes last.
 */
export function stepRows(m: Pick<AgentMessage, 'steps' | 'cards'>): StepRow[] {
  const reads = m.steps.map((s, i) => stepRow(s, `s${i}`));
  const cards = m.cards.map((c, i) => ({ c, at: c.after ?? Number.MAX_SAFE_INTEGER, i })).sort((a, b) => a.at - b.at || a.i - b.i);
  const out: StepRow[] = [];
  let ci = 0;
  for (let i = 0; i <= reads.length; i++) {
    while (ci < cards.length && cards[ci]!.at <= i) out.push(cardStep(cards[ci++]!.c));
    if (i < reads.length) out.push(reads[i]!);
  }
  while (ci < cards.length) out.push(cardStep(cards[ci++]!.c));
  return out;
}

/** "8 seconds", "1 second", "1 min 12 s". */
export function spoken(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return t('agents.panel.seconds', { count: s });
  const min = Math.floor(s / 60), rest = s % 60;
  return rest ? t('agents.panel.minSec', { min, s: rest }) : t('agents.panel.min', { min });
}

/** The Thinking row's live clock: "4s", "1m 12s". */
export function ticking(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? t('agents.panel.tickS', { s }) : t('agents.panel.tickMS', { m: Math.floor(s / 60), s: s % 60 });
}

/**
 * A reply's work line. While it works: the steps so far, open, and a live Thinking row. Once done: one folded line that
 * opens them ("Worked for 8 seconds"), "Stopped after 4 seconds" when you stopped it, and no line for a reply that
 * took no steps.
 */
export interface WorkView { rows: StepRow[]; running: boolean; summary: string | null; stopped: boolean }

export function workView(m: Pick<AgentMessage, 'steps' | 'cards' | 'status' | 'createdAt' | 'doneAt' | 'stopped'>): WorkView {
  const rows = stepRows(m);
  if (m.status === 'working') return { rows, running: true, summary: null, stopped: false };
  const took = m.doneAt ? m.doneAt - m.createdAt : null;
  if (m.stopped) return { rows, running: false, summary: took !== null ? t('agents.panel.stoppedAfter', { time: spoken(took) }) : t('agents.panel.stopped'), stopped: true };
  if (!rows.length) return { rows, running: false, summary: null, stopped: false };
  return { rows, running: false, summary: took !== null ? t('agents.panel.workedFor', { time: spoken(took) }) : t('agents.panel.steps', { count: rows.length }), stopped: false };
}

/**
 * Keys for the chat's follow logic (shared/chatScroll): each message, plus a reply once it's answered. Steps and cards
 * arriving while you're scrolled up never count as new; an answer counts once, so "1 new · Jump to latest" shows when
 * the reply you asked for lands below where you're reading.
 */
export const followKeys = (messages: readonly Pick<AgentMessage, '_id' | 'role' | 'status'>[]): string[] =>
  messages.flatMap((m) => (m.role === 'assistant' && m.status !== 'working' ? [m._id, `${m._id}:done`] : [m._id]));

/**
 * React keys for a chat's rows that hold from the moment you send to the server's copy, so neither your question nor
 * the reply under it mounts twice (which replayed the bubble's entrance and restarted Thinking on every send). A question
 * keys by the requestId it was sent under, and the reply that answers it by that same id; a question on its way uses
 * the same keys from its outbox id, which is that requestId. A message sent without one keys by its own id.
 */
export const askKey = (requestId: string): string => `ask:${requestId}`;
export const answerKey = (requestId: string): string => `answer:${requestId}`;
export function messageKeys(messages: readonly Pick<AgentMessage, '_id' | 'role' | 'requestId'>[]): string[] {
  return messages.map((m, i) => {
    if (m.role === 'user') return m.requestId ? askKey(m.requestId) : m._id;
    const asked = messages[i - 1];
    return asked?.role === 'user' && asked.requestId ? answerKey(asked.requestId) : m._id;
  });
}

/** The reply a question on its way draws until the server's copy takes its place: working, nothing done yet. */
export function pendingReply(send: Pick<AgentSend, 'id' | 'chat' | 'at' | 'going' | 'sent'>): AgentMessage {
  return { _id: answerKey(send.id) as AgentMessage['_id'], _creationTime: send.at, chatId: (send.sent?.chat ?? send.chat ?? '') as AgentMessage['chatId'], role: 'assistant', text: '', status: 'working', steps: [], cards: [], createdAt: send.going ?? send.at };
}

/** What Try again sends: the question the failed reply was answering, with the context and files it was asked with. */
export function retryOf(messages: readonly AgentMessage[], replyId: string): { text: string; context: AgentContext | null; files?: StoredFile[] } | null {
  for (let i = messages.findIndex((m) => m._id === replyId) - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user') return { text: m.text, context: m.context ?? null, ...(m.files?.length && m.fileIds?.length === m.files.length ? { files: m.files.map((f, j) => ({ storageId: m.fileIds![j]!, name: f.name, type: f.type, bytes: f.bytes })) } : {}) };
  }
  return null;
}

/** A suggestion's icon: a step's, or one of three only an ask needs (move to later, mark done, overdue). */
export type SuggestionIcon = StepIcon | 'later' | 'done' | 'overdue';

/**
 * A suggested ask in the empty chat: words that run one of yoji's own tools, an icon no other ask in its list shares,
 * and whether it only reads (it goes at once) or would change something (it lands in the box to check first).
 */
export interface Suggestion { text: string; icon: SuggestionIcon; reads: boolean }

/** Three or four asks for an empty chat, fitted to what the panel is looking at (the context chip). */
export function suggestions(ctx: AgentContext | null): Suggestion[] {
  if (ctx?.kind === 'task') return [
    { text: t('agents.panel.sug.leftOnTask'), icon: 'read', reads: true },
    { text: t('agents.panel.sug.split'), icon: 'create', reads: false },
    { text: t('agents.panel.sug.moveTomorrow'), icon: 'later', reads: false },
    { text: t('agents.panel.sug.markDone'), icon: 'done', reads: false },
  ];
  if (ctx?.kind === 'tasks') return [
    { text: t('agents.panel.sug.moveTheseTomorrow'), icon: 'later', reads: false },
    { text: t('agents.panel.sug.markTheseDone'), icon: 'done', reads: false },
    { text: t('agents.panel.sug.summarizeTasks'), icon: 'read', reads: true },
  ];
  if (ctx?.kind === 'project') return [
    { text: t('agents.panel.sug.openIn', { project: ctx.label }), icon: 'search', reads: true },
    { text: t('agents.panel.sug.overdueIn', { project: ctx.label }), icon: 'overdue', reads: true },
    { text: t('agents.panel.sug.finishedIn', { project: ctx.label }), icon: 'done', reads: true },
  ];
  if (ctx?.kind === 'doc') return [
    { text: t('agents.panel.sug.summarizeDoc'), icon: 'read', reads: true },
    { text: t('agents.panel.sug.docOpen'), icon: 'search', reads: true },
    { text: t('agents.panel.sug.docTasks'), icon: 'create', reads: false },
  ];
  if (ctx?.kind === 'item') return [
    { text: t('agents.panel.sug.toTask'), icon: 'create', reads: false },
    { text: t('agents.panel.sug.draftReply'), icon: 'draft', reads: false },
    { text: t('agents.panel.sug.summarizeThread'), icon: 'inbox', reads: true },
  ];
  return [
    { text: t('agents.panel.sug.dueToday'), icon: 'day', reads: true },
    { text: t('agents.panel.sug.moveDueToday'), icon: 'later', reads: false },
    { text: t('agents.panel.sug.summarizeInbox'), icon: 'inbox', reads: true },
    { text: t('agents.panel.sug.noDate'), icon: 'search', reads: true },
  ];
}
