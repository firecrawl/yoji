// Capy Captains in Agents: your Captains (long-lived Capy agents that run a crew of threads), what each
// needs from you, its recent conversation, and replying to it. The server holds the Capy API key
// (convex/capy.ts); these are the shapes both apps read and the pure helpers behind them.
import { capyWeb } from './config';
import { shipAsks, shipReply, stripShip, type ShipAsk, type ShipRow } from './ship';
import { ASK_OPTIONS_MAX, askMarkers, stripAsk, type AskRow, type CardClose } from './ask';
import { stripValue, type ValueRow } from './valueRequest';
import { t } from './i18n';

export type CaptainStatus = 'working' | 'waiting' | 'idle' | 'failed' | 'archived';

export interface Captain {
  id: string;
  name: string;
  /** The avatar's background colour. */
  color: string;
  /** The Captain's picture (its own upload, or Capy's preset face), or an emoji. */
  avatar: { image: string } | { emoji: string };
  /** Cleared from Agents: hidden under Archived until it needs you. */
  cleared?: boolean;
  /** When you pinned it in Agents; pinned Captains sit on top with pinned chats, and clearing one unpins it. */
  pinnedAt?: number;
  status: CaptainStatus;
  /** The Captain itself is waiting on you. */
  needsYou: boolean;
  /**
   * Capy still holds the Captain's ask open, but yoji counts it answered: you marked it answered (`you`), an agent
   * relayed your answer and the Captain finished a turn since (`relayed`, from `answeredVia`), or the ask came up from
   * its crew and no crew thread holds it any more (`closed`). yoji then shows it quiet instead of Needs you; Capy and
   * its other surfaces still show it waiting.
   */
  answered?: Answered;
  /**
   * You opened the chat since this ask came in. It still shows there and on the row's line, but leaves every counter
   * (the Captain's face, the Agents count and the app icon) until it asks something new.
   */
  seen?: boolean;
  /** Who relayed the answer, for `relayed`. */
  answeredVia?: string;
  /** How many crew threads are waiting on you. */
  crewNeedsYou: number;
  crewCount: number;
  unread: boolean;
  lastActivityAt: number;
  /** Capy has it queued to start behind other work (its queuedAt) and it isn't working yet. */
  queued?: boolean;
}

/** An agent's face beside its name: its colour, and its picture or emoji when it's a Captain; other threads get their initial. */
export interface AgentFace { name: string; color: string; avatar?: Captain['avatar'] }

/**
 * One transcript entry. `mine` is a message you wrote. `from` names the agent that sent a message to the Captain
 * (another thread or Captain) as "Sender → Captain" and `sender` is that agent's face. `senderId` is the thread id of
 * whoever wrote any message that isn't yours: the Captain's own id on its messages and forms, which carry no `from`.
 * `qa` is your answer to a question the Captain asked, as question and answer pairs.
 */
/** What capy:send answers: the id the message is listed under, and whether a retry with the same clientKey found it already sent. */
export interface CaptainSent { messageId: string; deduped: boolean }

export interface CaptainMessage { id: string; mine: boolean; text: string; at: number; key?: string; from?: string; sender?: AgentFace; senderId?: string; qa?: { q: string; a: string }[]; files?: CaptainAttachment[]; form?: CapyForm; ships?: ShipRow[]; asks?: AskRow[]; values?: ValueRow[]; closes?: CardClose[] }

/** How yoji came to count an ask Capy still holds open as answered (Captain.answered). */
export type Answered = 'you' | 'relayed' | 'closed';
/**
 * yoji's word on one thread's ask (the askStates table): still open, kept open on your word, or answered. A crew thread
 * also counts as answered once it reported again after asking (`final`), since a crew report can't close an ask in Capy.
 */
export type AskStateName = 'open' | 'kept' | Answered | 'final';
/**
 * yoji's word on one ask: the row it's pinned to (`anchor`), its state, who relayed the answer, Capy's wording when it
 * was pinned, whether no row of the thread's own raised it (`surfaced`, an ask Capy brings up from a Captain's crew),
 * whether a crew thread held an ask while that one was open (`fromCrew`), and whether you opened the chat since (`acked`).
 */
export interface AskWord { anchor: string; state: AskStateName; via?: string; text?: string; surfaced?: boolean; fromCrew?: boolean; acked?: boolean }

/** Whether yoji counts an ask answered: anything but open or kept open on your word. */
export const askAnswered = (r: Pick<AskWord, 'state'> | null | undefined): boolean => !!r && r.state !== 'open' && r.state !== 'kept';
/** Whether an ask stays off the counters: answered, or seen when you opened its chat. */
export const askOff = (r: Pick<AskWord, 'state' | 'acked'> | null | undefined): boolean => askAnswered(r) || !!r?.acked;

/** What a thread waits on you for, as Capy's API names it (`ask.kind`). */
export type AskKind = 'conversation' | 'environment' | 'mcp' | 'credits' | 'desktop' | 'feedback' | 'terminal';
/**
 * Capy's `ask` on a thread, Captain or crew item: what it waits on you for, and its one-line wording. A decision request
 * (request_decision) comes as a `conversation` ask keyed `ask:<its key>` with its title as `text`; its `title`,
 * `context`, `options` and `recommended` are read when Capy's API carries them.
 */
export interface CapyAsk { key?: string; kind: AskKind | string; text?: string | null; title?: string | null; context?: string | null; options?: unknown; recommended?: unknown }

/** A transcript row as far as telling asks apart goes. */
export interface AskTranscriptRow { id: string; source: string; tool?: string; text?: string; createdAt?: string; sender?: { id?: string } | null }

/** The row that raised an ask: a Captain message (a needs-you is one) or a form. */
const raisedAsk = (m: AskTranscriptRow) => m.source === 'assistant' || (m.source === 'tool' && !!m.tool && m.tool in FORM_TOOLS);

/**
 * Which ask a thread waits on, so yoji's own answer holds for that ask only. A form's key is its own (`environment:toolu_…`),
 * but every needs-you message and clarify card shares the key `conversation`, so those go by the row that raised them:
 * the newest Captain message or form row in `items` (oldest first). Null when `items` doesn't reach back to it.
 */
export function askAnchor(key: string, items: readonly AskTranscriptRow[]): string | null {
  if (key !== 'conversation') return key;
  const row = [...items].reverse().find(raisedAsk);
  return row ? `conversation@${row.id}` : null;
}

/**
 * The transcript row that raised an ask, when `items` reaches back to it: the row it's pinned to (a needs-you message,
 * or a form's own tool row, whose id is the form key's tool-call id). A decision request (`ask:<key>`) has no row of
 * that id: it's the newest request_decision row carrying the ask's wording (`text`), which Capy's API gives that row
 * as its text, so of a thread's several decision requests over time each is dated from its own row.
 */
export function askRow(anchor: string, items: readonly AskTranscriptRow[], text?: string | null): AskTranscriptRow | undefined {
  if (anchor.startsWith('ask:')) {
    const said = one(text).toLowerCase();
    return said ? [...items].reverse().find((m) => m.source === 'tool' && m.tool === 'request_decision' && one(m.text).toLowerCase() === said) : undefined;
  }
  const id = anchor.includes('@') ? anchor.slice(anchor.indexOf('@') + 1) : anchor.slice(anchor.indexOf(':') + 1);
  return items.find((m) => m.id === id);
}

/** When an ask was made: the time of the row that raised it (askRow), when `items` reaches back to it. */
export function askedAtOf(anchor: string, items: readonly AskTranscriptRow[], text?: string | null): number | undefined {
  const at = Date.parse(askRow(anchor, items, text)?.createdAt ?? '');
  return Number.isFinite(at) ? at : undefined;
}

/** Capy's line of context on an ask, when it gives one beyond the wording: a decision's context, else a title that differs. */
export function askContext(ask: CapyAsk | null | undefined): string | undefined {
  const flat = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
  const text = flat(ask?.text), line = flat(ask?.context) || (flat(ask?.title) !== text ? flat(ask?.title) : '');
  return line || undefined;
}

/** The rows after the one an ask is pinned to; all of `items` when it's older than the page. */
const rowsAfter = <T extends AskTranscriptRow>(items: readonly T[], anchor: string): T[] => items.slice(items.findIndex((m) => m.id === anchor.slice(anchor.indexOf('@') + 1)) + 1);

/**
 * Who relayed your answer to a needs-you, by thread id: an agent's message reached the thread after the row the ask is
 * pinned to (`anchor`), written after it too, and the thread did something after it, so it read the message. Null
 * when `items` doesn't reach back to the ask, when you wrote after the ask yourself (Capy then drops the ask on its
 * own), or for a form, which a relayed message can't answer.
 */
export function relayedBy(items: readonly AskTranscriptRow[], anchor: string): string | null {
  if (!anchor.startsWith('conversation@')) return null;
  const from = items.findIndex((m) => m.id === anchor.slice('conversation@'.length));
  if (from < 0) return null;
  const asked = Date.parse(items[from]!.createdAt ?? ''), after = items.slice(from + 1);
  if (after.some((m) => m.source === 'user' && !m.sender?.id)) return null;
  const i = after.findIndex((m) => m.source === 'user' && !!m.sender?.id && !(Date.parse(m.createdAt ?? '') < asked));
  return i >= 0 && after.slice(i + 1).some((m) => m.source === 'tool' || m.source === 'assistant') ? after[i]!.sender!.id! : null;
}

/** Whether a message carries a decision card (yoji:ship or yoji:ask), which makes it an ask of its own. */
const asksAgain = (m: AskTranscriptRow): boolean => raisedAsk(m) && (m.source === 'tool' || shipAsks(m.text ?? '').length > 0 || askMarkers(m.text ?? '').length > 0);

/**
 * Where a waiting thread's ask stands now, from its newest transcript page (oldest first) and yoji's last word on it
 * (`row`). A Captain's ask is the newest message or form that raised it (askAnchor), as before: a Captain's later
 * message is a new ask, since one that answers closes the ask in Capy. When the page has none (an ask Capy brought
 * up from the crew, or one older than the page), it's pinned to the newest row when yoji first saw it. A crew thread's
 * ask stays pinned where yoji first saw it while Capy's wording stays the same, since its reports to the Captain
 * can't close it in Capy, so what comes later reads as an answer to it:
 * - a later message with a decision card, or a later form, asks again: pinned there, open;
 * - your own word (marked answered, or still needing you) and an answer already found hold;
 * - a crew thread (`captainId`) that reported again with no card has moved on (`final`);
 * - an agent's message after the ask that the thread then acted on relays the answer (`relayed`, `by` that thread).
 * Opening the chat (`acked`) holds for the same pinned ask only.
 */
export function askNow(t: { captainId?: string; ask?: CapyAsk | null }, items: readonly AskTranscriptRow[], row?: AskWord | null): AskWord & { by?: string } {
  const key = t.ask?.key ?? 'conversation', text = t.ask?.text ?? undefined, raised = askAnchor(key, items);
  const pinned = row && row.text === text ? row.anchor : null;
  let anchor = (t.captainId ? pinned ?? raised : raised ?? pinned) ?? `${key}@${items[items.length - 1]?.id ?? 'none'}`;
  const word = { ...(text !== undefined ? { text } : {}), ...((anchor === pinned ? row!.surfaced : !raised) ? { surfaced: true } : {}), ...(anchor === pinned && row!.fromCrew ? { fromCrew: true } : {}) };
  if (pinned && raised && raised !== pinned && pinned.startsWith('conversation@')) {
    const after = rowsAfter(items, pinned), again = [...after].reverse().find(asksAgain);
    if (again) anchor = `conversation@${again.id}`;
    else if (t.captainId && row!.state === 'open' && after.some((m) => m.source === 'assistant')) return { anchor, state: 'final', ...word };
  }
  const same = row?.anchor === anchor;
  if (same && row!.state !== 'open') return { anchor, state: row!.state, ...(row!.via ? { via: row!.via } : {}), ...word, ...(row!.acked ? { acked: true } : {}) };
  const by = relayedBy(items, anchor);
  return { anchor, state: by ? 'relayed' : 'open', ...(by ? { by } : {}), ...word, ...(same && row!.acked ? { acked: true } : {}) };
}

/**
 * A Capy form as yoji shows it. `reply` (a needs-you ask) and `questions` (clarify_questions) are answered with a
 * message, which is all Capy's API takes; the API gives a clarify card's wording ("Answer 2 questions") but not its
 * questions or choices, so those are answered in your own words. Environment, desktop and terminal requests have no
 * API answer and open Capy.
 */
export type FormKind = 'reply' | 'decision' | 'questions' | 'environment' | 'desktop' | 'terminal';
/**
 * One choice on a Capy decision request: its button text, what picking it does, and the line a press sends when that
 * isn't the label. `verb` marks the Approve and Deny yoji adds to a request Capy's API sent without options, so each
 * app draws them in its own language.
 */
export interface DecisionOption { label: string; does?: string; reply?: string; verb?: 'approve' | 'deny' }
/**
 * A Capy decision request as yoji draws it: its key, one line of context, and its options with the lead first (the
 * recommended one, else the go side of a go-or-hold pair, else the first). `recommended` says the lead is the one Capy
 * recommended, and `approval` that the options are a go-or-hold pair, drawn as an approval. Capy's API doesn't carry a
 * request's options today, so yoji makes the one-click Approve and Deny itself when the request is a go-or-hold one
 * (see approvalOptions), or reads them from the message the agent sent with it (`prose`, withProseOptions); `pull` is the
 * pull request it asks to ship, when it names one. No options left means a request yoji can't answer with a click: the
 * card takes a written answer, and Capy is one link away.
 */
export interface CapyDecision { key: string; context?: string; options: DecisionOption[]; recommended: boolean; approval: boolean; pull?: { repo: string; number: number }; prose?: boolean }
export interface CapyForm { kind: FormKind; text: string; decision?: CapyDecision }

/** The transcript tools that put a form in front of you, and the ask kind each raises. */
export const FORM_TOOLS: Record<string, AskKind> = { clarify_questions: 'conversation', environment_request_variables: 'environment', request_desktop: 'desktop', request_terminal: 'terminal' };

const OPENS_CAPY: FormKind[] = ['environment', 'desktop', 'terminal'];

/**
 * The form for Capy's ask, or null when there's no real one to show: no ask, a kind yoji draws no card for, or empty
 * wording. `tool` is the transcript row that raised it, when known; a clarify row is a form even when the ask has no
 * wording.
 */
export function capyForm(ask: CapyAsk | null | undefined, tool?: string): CapyForm | null {
  if (!ask) return null;
  const text = (ask.text ?? '').trim(), clarify = tool === 'clarify_questions';
  const decision = ask.kind === 'conversation' && !clarify ? capyDecision(ask) : null;
  if (decision) return { kind: 'decision', text: one(ask.title) || text || decision.key, decision };
  if (ask.kind === 'conversation') return text || clarify ? { kind: clarify || /^answer (\d+|a|one) questions?$/i.test(text) ? 'questions' : 'reply', text } : null;
  return text && OPENS_CAPY.includes(ask.kind as FormKind) ? { kind: ask.kind as FormKind, text } : null;
}

const one = (s: unknown): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
/** The key a decision request asks under: `ask:<key>` in Capy's ask. */
const DECISION_KEY = /^ask:(.+)$/;
const GO = /^(?:approve[ds]?|yes|ok(?:ay)?|go(?: ahead| on)?|ship|merge|publish|deploy|release|send|accept|confirm|proceed|do it|lgtm|start|run)\b/i;
const HOLD = /^(?:hold|deny|no|not (?:yet|now)|wait|stop|skip|reject|decline|cancel|later|pause|don['’]?t)\b/i;

/** Which of two options says go and which says hold, when they are such a pair ("Ship all" and "Hold", Approve and Deny), else null. */
export function goOrHold(options: readonly DecisionOption[]): { go: number; hold: number } | null {
  if (options.length !== 2) return null;
  const [a, b] = options.map((o) => o.label) as [string, string];
  if (GO.test(a) && HOLD.test(b) && !HOLD.test(a)) return { go: 0, hold: 1 };
  if (GO.test(b) && HOLD.test(a) && !HOLD.test(b)) return { go: 1, hold: 0 };
  return null;
}

/**
 * A decision request from Capy's ask, or null when the ask isn't one. Its options are kept in order, blank and repeated
 * labels dropped and at most ASK_OPTIONS_MAX of them, with the lead moved first (CapyDecision).
 */
export function capyDecision(ask: CapyAsk): CapyDecision | null {
  const key = one(DECISION_KEY.exec(ask.key ?? '')?.[1]);
  if (!key) return null;
  const listed = (Array.isArray(ask.options) ? (ask.options as unknown[]) : []).flatMap((o): DecisionOption[] => {
    const row = o && typeof o === 'object' ? (o as Record<string, unknown>) : null;
    const label = one(typeof o === 'string' ? o : row?.label), does = one(row?.does);
    return label ? [{ label, ...(does ? { does } : {}) }] : [];
  });
  const options = listed.filter((o, i) => !listed.slice(0, i).some((p) => p.label.toLowerCase() === o.label.toLowerCase())).slice(0, ASK_OPTIONS_MAX);
  const picked = typeof ask.recommended === 'number' ? listed[ask.recommended] : undefined;
  const rec = picked ? options.findIndex((o) => o.label.toLowerCase() === picked.label.toLowerCase()) : -1;
  const pair = goOrHold(options), lead = rec >= 0 ? rec : pair ? pair.go : 0;
  const context = one(ask.context);
  if (!options.length && ask.options == null) {
    const made = approvalOptions(key, one(ask.title) || one(ask.text));
    return { key, ...(context ? { context } : {}), options: made?.options ?? [], recommended: false, approval: !!made, ...(made?.pull ? { pull: made.pull } : {}) };
  }
  return {
    key,
    ...(context ? { context } : {}),
    options: options.length ? [options[lead]!, ...options.filter((_, i) => i !== lead)] : [],
    recommended: rec >= 0,
    approval: !!pair,
  };
}

const PULL_IN_TEXT = /(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pulls?\/(\d+)|\b([\w.-]+\/[\w.-]+)#(\d+)\b/gi;
/** A request that asks you to let something go ahead, by its title's first word: ship, merge, sync, deploy, approve. */
const GO_TITLE = /^(?:ship|merge|sync|deploy|release|publish|approve|land|roll ?out|run|start|launch|install|enable)\b/i;

/** The one pull request a decision's title names in full (`owner/name#123` or its GitHub link), or null when it names none or several. */
export function titlePull(title: string): { repo: string; number: number } | null {
  const found = [...title.matchAll(PULL_IN_TEXT)].map((m) => ({ repo: (m[1] ?? m[3])!, number: Number(m[2] ?? m[4]) }));
  const keys = new Set(found.map((p) => `${p.repo.toLowerCase()}#${p.number}`));
  return keys.size === 1 ? found[0]! : null;
}

/**
 * Approve and Deny for a decision request Capy sent without options, when it is a go-or-hold one: a title that names
 * one pull request in full answers like its ship card ("ship it on owner/name#123" or "no on owner/name#123"), any
 * other title that starts with a go word ("Ship", "Sync", "Merge"…) answers like a yoji:ask card ("go on <key>" or "no
 * on <key>"). Null for every other request, such as "Decide what happens to the 5 overdue tasks".
 */
export function approvalOptions(key: string, title: string): { options: DecisionOption[]; pull?: { repo: string; number: number } } | null {
  const pull = titlePull(title);
  if (!pull && !GO_TITLE.test(title.trim())) return null;
  const reply = (go: boolean) => (pull ? shipReply(pull, go) : `${go ? 'go' : 'no'} on ${key}`);
  return { options: [{ label: 'Approve', reply: reply(true), verb: 'approve' }, { label: 'Deny', reply: reply(false), verb: 'deny' }], ...(pull ? { pull } : {}) };
}

/**
 * Whether a ship card is the same request as a Capy decision request, so yoji shows one card for both: the marker's
 * `key` (ShipAsk.decision) is the request's key, the request names the card's pull request in full, or names it by repository name and
 * number in its title (`studio#23421`) or key (`ship-site-847`).
 */
export function decisionShips(d: Pick<CapyDecision, 'key' | 'pull'>, title: string, ship: Pick<ShipAsk, 'repo' | 'number' | 'decision'>): boolean {
  if (ship.decision && ship.decision.toLowerCase() === d.key.toLowerCase()) return true;
  if (d.pull && d.pull.repo.toLowerCase() === ship.repo.toLowerCase() && d.pull.number === ship.number) return true;
  const name = ship.repo.split('/').pop()!.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^\\w.-])${name}#${ship.number}(?!\\d)`, 'i').test(title) || new RegExp(`(?:^|[-_:/])${name}[-_#]${ship.number}$`, 'i').test(d.key);
}

/** A list line whose item opens with a bold label: "1. **Label** (my pick): what it does" or "- **Label:** what it does". */
const PROSE_OPTION = /^\s{0,3}(?:\d{1,2}[.)]|[-*•])\s+\*\*(.+?)\*\*\s*(.*)$/;
/** The words that mark the option an agent recommends, inside parentheses or brackets. */
const PROSE_PICK = /\s*[([](?:my pick|recommended|my recommendation|suggested)[)\]]\s*/i;
const tidy = (s: string): string => s.replace(/\*\*|__/g, '').replace(/^[\s:.,\u2013\u2014-]+|[\s:,\u2013\u2014-]+$/g, '').replace(/\s+/g, ' ').trim();

/**
 * A decision's options as its agent wrote them out for you in the message that went with it, since Capy's API leaves
 * them out: the first run of two to ASK_OPTIONS_MAX list lines that each open with a bold label, such as
 * "1. **Go, personal token** (my pick): only your Captains can use it". Each becomes an option that answers
 * "<label> on <key>", what follows the label is what it does, and the one marked (my pick) or (recommended) is the
 * recommended one. Null when the message has no such run.
 */
export function proseOptions(text: string, key: string): { options: DecisionOption[]; recommended: number } | null {
  const runs: DecisionOption[][] = [];
  let run: DecisionOption[] = [], picks: number[] = [];
  const marks: number[][] = [];
  const end = () => (run.length && (runs.push(run), marks.push(picks)), (run = []), (picks = []));
  for (const line of text.split('\n')) {
    const m = PROSE_OPTION.exec(line);
    if (!m) {
      if (line.trim()) end();
      continue;
    }
    const picked = PROSE_PICK.test(m[1]!) || PROSE_PICK.test(m[2]!);
    const label = tidy(m[1]!.replace(PROSE_PICK, ' ')), does = tidy(m[2]!.replace(PROSE_PICK, ' ')).slice(0, 300);
    if (!label || label.length > 80) {
      end();
      continue;
    }
    if (picked) picks.push(run.length);
    run.push({ label, ...(does ? { does } : {}), reply: `${label} on ${key}` });
  }
  end();
  const at = runs.findIndex((r) => r.length >= 2);
  const options = at >= 0 ? runs[at]! : null;
  if (!options || options.length > ASK_OPTIONS_MAX || new Set(options.map((o) => o.label.toLowerCase())).size !== options.length) return null;
  return { options, recommended: marks[at]!.length === 1 ? marks[at]![0]! : -1 };
}

/**
 * A Capy decision request with no options filled in from the message its agent sent with it (proseOptions): the first
 * of the agent's messages after the request's row (`items` oldest first; the row's text is the request's title), with
 * nothing from you or another agent between them. The recommended option leads. Any other form comes back as it was.
 */
export function withProseOptions(form: CapyForm | null, items: readonly AskTranscriptRow[]): CapyForm | null {
  const d = form?.decision;
  if (!form || !d || d.options.length) return form;
  const title = one(form.text).toLowerCase();
  const at = items.map((m) => m.source === 'tool' && m.tool === 'request_decision' && one(m.text).toLowerCase() === title).lastIndexOf(true);
  if (at < 0) return form;
  const after = items.slice(at + 1), stop = after.findIndex((m) => m.source === 'user');
  const said = (stop < 0 ? after : after.slice(0, stop)).find((m) => m.source === 'assistant');
  const found = said ? proseOptions(said.text ?? '', d.key) : null;
  if (!found) return form;
  const { options, recommended } = found, lead = Math.max(0, recommended);
  return { ...form, decision: { ...d, options: [options[lead]!, ...options.filter((_, i) => i !== lead)], recommended: recommended >= 0, approval: false, prose: true } };
}

/** The form a thread puts in front of you now: its ask, only while Capy says it needs you. A plain final message has none. */
export const liveForm = (t: { needsYou: boolean; ask?: CapyAsk | null }, tool?: string): CapyForm | null => (t.needsYou ? capyForm(t.ask, tool) : null);

/** Whether yoji can answer the form itself (with a message); the rest open Capy. */
export const answersInYoji = (f: Pick<CapyForm, 'kind'>): boolean => f.kind === 'reply' || f.kind === 'decision' || f.kind === 'questions';

/** The note under a form: its kind's, except a decision whose options yoji has, which needs none. */
export const formNote = (f: CapyForm): string | undefined => (f.decision?.options.length ? undefined : FORM_COPY[f.kind].note);

/** A form's heading, and what to do when yoji can't answer it. */
export const FORM_COPY: Record<FormKind, { title: string; note?: string }> = {
  reply: { get title() { return t('agents.status.restYou'); } },
  decision: { get title() { return t('agents.card.decision'); }, get note() { return t('agents.form.decisionNote'); } },
  questions: { get title() { return t('agents.form.questions'); }, get note() { return t('agents.form.questionsNote'); } },
  environment: { get title() { return t('agents.form.environment'); }, get note() { return t('agents.form.environmentNote'); } },
  desktop: { get title() { return t('agents.form.desktop'); }, get note() { return t('agents.form.desktopNote'); } },
  terminal: { get title() { return t('agents.form.terminal'); }, get note() { return t('agents.form.terminalNote'); } },
};

/** A file on a Captain message, as Capy lists it. */
/** A file on a Captain message; `location` and `path` say where it lives in Capy Drive when the Captain delivered a drive file. */
export interface CaptainAttachment { name: string; mediaType: string; fileId?: string; location?: string; path?: string; title?: string }
/** A file going with a message you send a Captain: its id from Capy's POST /files. */
export type CaptainFile = { fileId: string; name: string };
export type CaptainUploadArgs = { name: string; mediaType: string; sizeBytes: number };
/** Where the app PUTs one attachment's bytes, and the id the send then carries. */
export interface CaptainUploadTarget { fileId: string; url: string; expiresAt: string }

/** Capy's avatar backgrounds, for an agent with no face of its own. */
export const FACE_COLORS = ['#5AAB6B', '#EF722A', '#B44D45', '#4471D0', '#AC6A51', '#AAA344', '#AE69B1', '#CE7492', '#E0A033', '#77AD40'];

/** The same colour for the same agent every time. */
export const faceColor = (key: string): string => FACE_COLORS[[...key].reduce((h, ch) => (h * 31 + ch.codePointAt(0)!) >>> 0, 7) % FACE_COLORS.length]!;

/** The letter a face without a picture shows. */
export const faceInitial = (name: string): string => (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? '?').toUpperCase();

/** Who sent an agent message. A server from before `sender` sends only the "Sender → Captain" line, so the name gets a coloured initial. */
export function senderFace(m: Pick<CaptainMessage, 'from' | 'sender'>): AgentFace {
  if (m.sender) return m.sender;
  const name = m.from?.split(' → ')[0]?.trim() || 'Another agent';
  return { name, color: faceColor(name) };
}

/** What a Captain chat draws: a message, or a run of agent messages folded into one quiet row. */
export type CaptainChatItem = { kind: 'message'; m: CaptainMessage } | { kind: 'agents'; key: string; notes: CaptainMessage[]; open: boolean };

/** How many of the newest agent messages a chat with nothing for you shows as their own rows, below the fold. */
export const QUIET_PREVIEW = 3;

/** A chat with nothing for you in it: no message from you or the Captain, only agent messages between it and its crew (or none). */
export const quietChat = (messages: readonly Pick<CaptainMessage, 'from'>[]): boolean => messages.every((m) => !!m.from);

/**
 * Folds two or more agent messages in a row into one row that opens on click. A run stays open while it's the
 * newest thing in the chat and the Captain is working, so you can watch it land; once you or the Captain write after
 * it, it folds. A lone agent message stays its own one-line row. `key` is the run's first message, so a run that
 * grows keeps any open or shut you chose. In a chat with nothing for you (`preview`, quietChat), the newest
 * QUIET_PREVIEW agent messages stay their own one-line rows under the fold, so the chat shows what's going on.
 */
export function foldAgentRuns(messages: readonly CaptainMessage[], working: boolean, preview = quietChat(messages)): CaptainChatItem[] {
  const out: CaptainChatItem[] = [];
  for (let i = 0; i < messages.length; ) {
    const m = messages[i]!;
    if (!m.from) {
      out.push({ kind: 'message', m });
      i++;
      continue;
    }
    let j = i;
    while (j < messages.length && messages[j]!.from) j++;
    const notes = messages.slice(i, j), shown = preview && j === messages.length ? Math.min(QUIET_PREVIEW, notes.length) : 0;
    const folded = notes.slice(0, notes.length - shown);
    if (folded.length === 1) out.push({ kind: 'message', m });
    else if (folded.length) out.push({ kind: 'agents', key: m.id, notes: folded, open: !shown && working && j === messages.length });
    for (const n of notes.slice(notes.length - shown)) out.push({ kind: 'message', m: n });
    i = j;
  }
  return out;
}

/** The agents in a folded run, each once, in the order they first wrote. */
export function runSenders(notes: readonly CaptainMessage[]): AgentFace[] {
  const seen = new Map<string, AgentFace>();
  for (const n of notes) {
    const f = senderFace(n);
    if (!seen.has(f.name)) seen.set(f.name, f);
  }
  return [...seen.values()];
}

/** A folded run's line: "3 agent messages · Bramble, Juniper". */
export const runLabel = (notes: readonly CaptainMessage[]): string => t('agents.run.label', { count: notes.length, names: runSenders(notes).map((f) => f.name).join(', ') });

/** Your answer to the Captain's question, as Capy writes it after a clarify_questions card: "**Q:** …\n**A:** …" pairs. */
export function answerPairs(text: string): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = [];
  for (const m of text.matchAll(/\*\*Q:\*\*\s*([\s\S]*?)\n\*\*A:\*\*\s*([\s\S]*?)(?=\n\*\*Q:\*\*|$)/g)) out.push({ q: m[1]!.trim(), a: m[2]!.trim() });
  return out;
}

export interface CaptainView {
  captain: Captain;
  /** The digest's "Needs you" items, newest Captain wording. */
  needs: string[];
  /** The crew threads waiting on you, with the form each waits on when Capy says (answered in yoji, or opening Capy). */
  crew: { id: string; title: string; form?: CapyForm }[];
  /** What the Captain itself waits on you for when no transcript row shows it (a needs-you ask), else null. */
  ask?: CapyForm | null;
  /** The crew threads still running (working, or waiting on their own wake), which the Captain hears back from. */
  waitingOn?: { id: string; title: string }[];
  /** Your last messages with the Captain and its replies (at least 30 when it has them), with the agent notes between, oldest first; tool rows are left out. */
  messages: CaptainMessage[];
  /** When `messages` hold nothing for you (quietChat): the Captain's newest own summary line, from its last report to an agent or end of turn. */
  latest?: { text: string; at: number } | null;
  /** Where earlier messages continue (capy:earlier), or null at the start of the Captain's history. */
  before?: string | null;
  /** Unused since the Open asks tray went: the cards dismissed with its × (capy:dismissCard). capy:view still returns them. */
  dismissed?: string[];
}

/** Earlier messages from a Captain's history, oldest first, and where the ones before them continue. */
export interface CaptainEarlier { messages: CaptainMessage[]; before: string | null }

/**
 * Earlier messages you loaded, kept joined to the view as it moves on: the view's messages that a reread no longer
 * includes (newer ones pushed them out) move into `earlier`, so nothing drops out between the two.
 */
export function keepEarlier(earlier: readonly CaptainMessage[], was: readonly CaptainMessage[], now: readonly CaptainMessage[]): CaptainMessage[] {
  if (!earlier.length || !now.length) return [...earlier];
  const ids = new Set(now.map((m) => m.id)), have = new Set(earlier.map((m) => m.id));
  const cut = was.findIndex((m) => m.id === now[0]!.id);
  const left = (cut < 0 ? was : was.slice(0, cut)).filter((m) => !ids.has(m.id) && !have.has(m.id));
  return [...earlier.filter((m) => !ids.has(m.id)), ...left];
}

/** A crew thread as Capy's API lists it under its Captain. */
export interface CrewThread { id: string; title?: string; status: string; archived: boolean; needsYou: boolean; mentionCount?: number; ask?: CapyAsk | null; lastActivityAt?: string | null; queuedAt?: string | null }

/**
 * Whether a crew thread waits on you now. Capy's needsYou flag stays on after a crew thread moves on (a working
 * thread still carried it), so a thread counts only when it is at rest, not archived, flagged, and has mentioned you
 * since you last read it.
 */
export const crewWaitsOnYou = (t: CrewThread): boolean => !t.archived && t.status !== 'working' && t.needsYou && (t.mentionCount ?? 0) > 0;

/** A crew thread with an ask yoji should read: flagged and not archived (a working one keeps its word until its turn ends). */
export const crewAsking = (t: CrewThread): boolean => !t.archived && t.needsYou;

/**
 * Whether a crew thread still holds an ask its Captain can bring up: at rest, not archived, flagged, and not answered,
 * moved on or relayed by yoji's word (`word`). Mentions don't matter here: a crew thread asks its Captain, not you.
 */
export const crewHolds = (t: CrewThread, word: Pick<AskWord, 'state'> | null | undefined): boolean => !t.archived && t.status !== 'working' && t.needsYou && !askAnswered(word);

/** A crew thread the Captain is still waiting on: not archived, and working, waiting on its own wake, or queued to start. */
export const crewInFlight = (t: CrewThread): boolean => !t.archived && (t.status === 'working' || t.status === 'waiting' || !!t.queuedAt);

/** What a resting Captain waits on: you (its last turn asked you something) and the crew threads still in flight. */
export interface Rest { you: boolean; threads: { id: string; title: string }[] }

/**
 * What a Captain at rest waits on, for the quiet line under the chat: you when its last turn asked you (needsYou), and
 * the crew threads it's waiting on while it waits for a wake. Null while it works (the Working line shows) or has
 * nothing pending.
 */
export function restingLine(c: Pick<Captain, 'status' | 'needsYou' | 'answered'>, waitingOn: readonly { id: string; title: string }[]): Rest | null {
  if (c.status === 'working') return null;
  const threads = c.status === 'waiting' ? [...waitingOn] : [];
  const you = c.needsYou && !c.answered;
  return you || threads.length ? { you, threads } : null;
}

/** A thread title cut to fit the line. */
export const clipTitle = (title: string, n = 28): string => (title.length > n ? `${title.slice(0, n - 1).trimEnd()}…` : title);

/**
 * The line's words, as plain text with the thread count apart so it can open the list: "Waiting on you",
 * "Waiting on 1 thread: <title>", "Waiting on 6 threads", "Waiting on you and 2 threads". Capy's API has no thread codes,
 * so a lone thread goes by its title.
 */
export function restWords(r: Rest): { lead: string; count: string | null; tail: string } {
  const n = r.threads.length;
  if (!n) return { lead: t('agents.status.restYou'), count: null, tail: '' };
  const [lead = '', tail = ''] = t(r.you ? 'agents.status.restYouAnd' : n === 1 ? 'agents.status.restOne' : 'agents.status.restMany', { threads: '\u0000', title: clipTitle(r.threads[0]!.title) }).split('\u0000');
  return { lead, count: t('agents.status.restThreads', { count: n }), tail };
}

/** What a Captain row says under its name. */
export const captainLine = (c: Captain): string =>
  c.needsYou && !c.answered ? t('agents.captain.needsYou') : c.crewNeedsYou ? t('agents.status.crewNeedsYou', { count: c.crewNeedsYou }) : c.needsYou ? answeredLine(c) : c.status === 'working' ? t('agents.captain.working') : t('agents.captain.withCrew', { status: CAPTAIN_STATUS[c.status], count: c.crewCount });

/**
 * The light-grey word under a Captain's name in the Agents list: what its own Capy thread is doing. Only Working,
 * Waiting, Idle or Queued; a Captain whose last turn failed reads Idle, since it rests until you write. Needs-you,
 * answered and crew words stay out of it (the dot and the face's badge carry those).
 */
export const captainWord = (c: Pick<Captain, 'status' | 'queued'>): string =>
  c.status === 'working' ? CAPTAIN_STATUS.working : c.queued ? t('agents.status.queued') : c.status === 'failed' ? CAPTAIN_STATUS.idle : CAPTAIN_STATUS[c.status];

/** What a Captain whose ask yoji counts answered says instead of Needs you. */
export const answeredLine = (c: Pick<Captain, 'answered' | 'answeredVia'>): string =>
  c.answered === 'relayed' ? (c.answeredVia ? t('agents.status.answeredVia', { name: c.answeredVia }) : t('agents.status.answeredViaAgent')) : c.answered === 'closed' ? t('agents.status.answeredInCrew') : t('agents.status.markedAnswered');

/**
 * Whether a cleared Captain comes back: only for something new since you cleared it (the Captain itself now needs
 * you, or more crew threads do), so clearing one whose crew is still waiting sticks.
 */
export const clearedBack = (c: Captain, at: { needs: boolean; crew: number }): boolean => (c.needsYou && !at.needs) || c.crewNeedsYou > at.crew;

/** Captains that need you first, then the most recently active. */
export const sortCaptains = (list: readonly Captain[]): Captain[] =>
  [...list].sort((a, b) => Number(waiting(b)) - Number(waiting(a)) || b.lastActivityAt - a.lastActivityAt);

/** What a Captain's face counts: its own ask until it's answered or you've opened the chat, plus its crew threads that count. */
export const captainNeed = (c: Pick<Captain, 'needsYou' | 'answered' | 'seen' | 'crewNeedsYou'>): number => (c.needsYou && !c.answered && !c.seen ? 1 : 0) + c.crewNeedsYou;

export const waiting = (c: Captain): boolean => captainNeed(c) > 0;

/** How many Captains want you, for the Agents badge. */
export const captainsBadge = (list: readonly Captain[]): number => list.filter((c) => !c.cleared && waiting(c)).length;

/** The bullet lines under the digest's "## Needs you" heading, without their trailing " · Fri 09:19 UTC" stamp. */
export function needsYouLines(markdown: string): string[] {
  const out: string[] = [];
  let inside = false;
  for (const line of markdown.split('\n')) {
    if (/^#{1,6}\s/.test(line)) {
      if (inside) break;
      inside = /^#{1,6}\s+needs you\b/i.test(line);
      continue;
    }
    const item = inside ? /^\s*[-*]\s+(.*)$/.exec(line)?.[1] : undefined;
    if (item) out.push(item.replace(/\s+·\s+(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b[^·]*$/, '').trim());
  }
  return out;
}

/** Capy writes mentions as <@user_…>, which mean nothing outside Capy, so they're dropped. */
/**
 * A chat message as the chat draws it: HTML comments (<!-- … -->), which a message can carry for another app to read, are
 * hidden, as Markdown hides them; inside a code block or code span they stay, since there they are the text. The message
 * itself keeps them, so whatever reads it still finds them.
 */
export const hideComments = (text: string): string =>
  text.includes('<!--') ? text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/).map((part, i) => (i % 2 ? part : part.replace(/<!--[\s\S]*?-->/g, ''))).join('').trim() : text;

export const cleanCaptainText = (text: string): string => stripValue(stripAsk(stripShip(text))).replace(/<@user_[A-Za-z0-9]+>[,:]?\s*/g, '').trim();

/** A Captain's status as the apps show it, in the language in use. */
export const CAPTAIN_STATUS: Record<CaptainStatus, string> = {
  get working() { return t('agents.captain.workingLabel'); },
  get waiting() { return t('agents.inflight.status.waiting'); },
  get idle() { return t('agents.status.idle'); },
  get failed() { return t('agents.status.failed'); },
  get archived() { return t('agents.status.archived'); },
};

/** Where the Captain opens in Capy. */
export const captainUrl = (id: string): string => `${capyWeb()}/thread/${id}`;

/**
 * A message you sent that the Captain's transcript doesn't show yet. Capy lists a steered message only once the
 * Captain picks it up (about five seconds for an idle Captain, longer for a busy one), so the apps draw it until then,
 * and capy:view waits on the server for it to land instead of the app polling.
 * `before` is the ids of your messages already on screen when you sent it.
 */
/**
 * A message to a Captain on its way. `waiting`: held on this device until the connection is back. `tried`: a send went
 * out at least once, so the transcript is checked for its key before it goes again.
 */
export interface PendingCaptainSend { text: string; key: string; at: number; sent: boolean; before: string[]; files?: { name: string; type: string; preview?: string }[]; failed?: string; waiting?: boolean; tried?: boolean }

/** Whether a pending send's server copy has arrived: the message Capy keeps under its clientKey, or one of yours with its text that wasn't there when you sent it. */
export const sendLanded = (p: Pick<PendingCaptainSend, 'text' | 'before'> & { key?: string }, messages: readonly CaptainMessage[]): boolean =>
  messages.some((m) => m.mine && ((!!p.key && m.key === p.key) || (!p.before.includes(m.id) && m.text === cleanCaptainText(p.text))));

/** The newest send that has gone out but isn't in the transcript yet: the one capy:view should wait for. */
export const landingSend = (pending: readonly PendingCaptainSend[]): PendingCaptainSend | null => [...pending].reverse().find((p) => p.sent) ?? null;

/** How often an on-screen Agents list rereads your Captains; off screen, the server's own poll keeps them fresh. */
export const CAPTAINS_REFRESH = 15_000;

/** Whether the Captains list should be reread now: only while on screen, and not just after another view reread it. */
export const captainsRefreshDue = (onScreen: boolean, now: number, refreshedAt: number): boolean => onScreen && now - refreshedAt >= CAPTAINS_REFRESH - 1_000;

/**
 * Whether a view that just came back may replace the one on screen. Reads overlap (a send's landing wait, a poll, the
 * reread on coming back to the foreground, a request iOS froze in the background), so one that started earlier can
 * finish later; it never takes the chat back to an older newest message. Form rows carry Capy's tool-call ids
 * (toolu_…), which don't sort by time, so they don't count.
 */
export function newerView(shown: Pick<CaptainView, 'messages'> | null, next: Pick<CaptainView, 'messages'>): boolean {
  const last = (v: Pick<CaptainView, 'messages'>) => v.messages.reduce((top, m) => (!m.form && m.id > top ? m.id : top), '');
  return !shown || last(next) >= last(shown);
}

/** How often an open Captain is reread: never while off screen, every 6 s while it works, every 20 s otherwise. */
export const captainPollMs = (onScreen: boolean, working: boolean): number | null => (!onScreen ? null : working ? 6_000 : 20_000);

