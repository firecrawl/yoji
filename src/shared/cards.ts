// What a ship or decision card shows, worked out the same way on Mac and phone from three sources, newest wins last:
// your replies in the Captain's transcript (capy:view folds a card once it sees one), your later messages anywhere in
// the loaded chat (an answer that landed on a newer page than its card), and the outbox of sends that haven't landed
// yet (which persists a reply once it has gone out). A card that was decided by any of them never offers its buttons
// again, across reloads and devices. Only these complete a card: your answer (its button, `<id>: …`, a later message
// of yours that names it, cardsNamed, an approval you typed, typedApproval, or typed feedback on a ship card,
// shipFeedback), a ship card's pull request landing or closing on GitHub (ShipRow.pull, which wins), the agent asking the same card
// again in a later message (the old one shows "Replaced", or "Superseded" for a pull request at a new head), or the
// agent closing it with a yoji:close marker ("Closed by" the Captain). Anything else the agent or you say after it
// leaves it open where it was asked.
import { askDecision, askOtherReply, type AskRow, type CardClose } from './ask';
import type { CaptainMessage, PendingCaptainSend } from './captains';
import { chatDay, clockTime } from './chatTime';
import { t, type Key } from './i18n';
import { pullLanded, shipDecision, shipRef, shipReply, typedApproval, typedText, type PullLanding, type ShipRow } from './ship';
import { valueCard, type ValueRow } from './valueRequest';

/**
 * Where a card is: waiting on you, your reply on its way, settled either way, answered in your own words, closed by the
 * agent, asked again in a later message, or a reply that failed to send. A ship card is also `shipped` once its pull
 * request is on its base branch, or `dropped` when it was closed on GitHub without landing.
 */
export type CardPhase = 'idle' | 'sending' | 'approved' | 'denied' | 'answered' | 'closed' | 'replaced' | 'error' | 'shipped' | 'dropped';
/**
 * A card's state. `reply` is the message the card sent or is sending, `label` the button or choice behind it
 * ("Approve", an option's label, or what you wrote under Other), `key` the outbox send a retry resends, `by` the
 * Captain that closed it, `head` the new head commit a superseded ship card was asked again at.
 */
export interface CardState { phase: CardPhase; reply?: string; label?: string; error?: string; key?: string; by?: string; head?: string; pull?: PullLanding }
/** A send in the Captain outbox, as far as cards read it. */
export type CardSend = Pick<PendingCaptainSend, 'text' | 'key' | 'sent' | 'failed'>;

/**
 * A decided card's lead word: Approved or Denied for those buttons (a ship card is approved, not yet shipped: the
 * Captain merges after checking the sha), Changes requested for a ship card you answered in words, Superseded for one
 * asked again at a new head, else the choice itself.
 */
export const decidedWord = (card: Pick<CardState, 'phase' | 'label' | 'head'>): string => {
  const word = decided(card);
  return word ? t(`agents.decided.${word}`) : card.label ?? '';
};

/** Which lead word a decided card gets, or null when its own choice (`label`) is the word. Labels stay English: they're what the card sent. */
function decided(card: Pick<CardState, 'phase' | 'label' | 'head'>): 'shipped' | 'closed' | 'answered' | 'changes' | 'superseded' | 'replaced' | 'approved' | 'denied' | null {
  if (card.phase === 'shipped') return 'shipped';
  if (card.phase === 'dropped' || card.phase === 'closed') return 'closed';
  if (card.phase === 'answered') return card.label === CHANGES ? 'changes' : card.label === undefined ? 'answered' : null;
  if (card.phase === 'replaced') return card.head ? 'superseded' : 'replaced';
  if (card.label === 'Approve' || (card.phase === 'approved' && !card.label)) return 'approved';
  if (card.label === 'Deny' || (card.phase === 'denied' && !card.label)) return 'denied';
  return null;
}

/**
 * When you decided a card under messages[i]: the time of your first message after it that `answers` it (the one that
 * settled it), or undefined when that message isn't loaded or the answer is still in the outbox.
 */
export function decidedAt(messages: readonly Pick<CaptainMessage, 'mine' | 'text' | 'at'>[], i: number, answers: (text: string) => boolean): number | undefined {
  return messages.slice(i + 1).find((m) => { const t = m.mine && m.text ? typedText(m.text) : ''; return !!t && answers(t); })?.at;
}

/**
 * When a ship card under messages[i] was settled: when its pull request landed or closed, when the agent closed it or
 * asked it again, else when you answered it (decidedAt).
 */
export function shipDecidedAt(messages: readonly Pick<CaptainMessage, 'mine' | 'text' | 'at'>[], i: number, ship: ShipRow): number | undefined {
  const phase = shipCard(ship, []).phase;
  if (phase === 'shipped' || phase === 'dropped') return ship.pull?.at;
  if (ship.state === 'closed' || ship.state === 'replaced') return ship.closedAt;
  return decidedAt(messages, i, (t) => shipDecision(t, ship) !== null || t === ship.said);
}

/**
 * Who decided a card and when, as its details say it: "Approved by you · Today 10:02 AM", "Chosen by you" for an option,
 * "Closed by Atlas" when the agent closed it, "Asked again" when a later card replaced it ("Superseded by <sha>" at a
 * new head), and no time when it isn't known.
 */
export function decidedBy(card: Pick<CardState, 'phase' | 'label' | 'by' | 'head' | 'pull'>, at: number | undefined, now: number): string {
  const line = decidedLine(card);
  return at === undefined ? line : t('agents.decided.at', { line, day: chatDay(at, now), time: clockTime(at) });
}

function decidedLine(card: Pick<CardState, 'phase' | 'label' | 'by' | 'head' | 'pull'>): string {
  if (card.phase === 'shipped') {
    const base = card.pull?.base ?? t('agents.decided.baseBranch'), commit = card.pull?.commit, landed = card.pull?.state === 'landed';
    return commit ? t(landed ? 'agents.decided.landedOnAs' : 'agents.decided.mergedIntoAs', { base, commit }) : t(landed ? 'agents.decided.landedOn' : 'agents.decided.mergedInto', { base });
  }
  if (card.phase === 'dropped') return t('agents.decided.closedOnGitHub');
  if (card.phase === 'closed') return t('agents.decided.closedBy', { name: card.by ?? t('agents.decided.theAgent') });
  if (card.phase === 'replaced') return card.head ? t('agents.decided.supersededBy', { head: card.head }) : t('agents.decided.askedAgain');
  const word = decided(card);
  const by: Key = word === 'approved' ? 'agents.decided.approvedBy' : word === 'denied' ? 'agents.decided.deniedBy' : word === 'answered' ? 'agents.decided.answeredBy' : word === 'changes' ? 'agents.decided.changesBy' : 'agents.decided.chosenBy';
  return t(by);
}

/** What a ship card you answered in your own words says it was: anything but its Approve or Deny asks for something else first. */
const CHANGES = 'Changes requested';

/** The longest note a settled card shows of what you said. */
const NOTE_MAX = 60;

/**
 * The short note under a settled card's title when no button settled it: what you said, in quotes and cut at a word
 * past NOTE_MAX characters, "Closed by Atlas" when the agent closed it, or "Asked again below" when a later card replaced
 * it ("New head <sha> below" when it moved). Undefined for a button or reply.
 */
export function cardNote(card: Pick<CardState, 'phase' | 'reply' | 'by' | 'head' | 'pull'>): string | undefined {
  if (card.phase === 'shipped') {
    if (card.pull?.state !== 'landed') return t('agents.decided.mergedInto', { base: card.pull?.base ?? t('agents.decided.baseBranch') });
    return card.pull.commit ? t('agents.decided.noteOnAs', { base: card.pull.base, commit: card.pull.commit }) : t('agents.decided.noteOn', { base: card.pull.base });
  }
  if (card.phase === 'dropped') return t('agents.decided.noteDropped');
  if (card.phase === 'closed') return t('agents.decided.closedBy', { name: card.by ?? t('agents.decided.theAgent') });
  if (card.phase === 'replaced') return card.head ? t('agents.decided.noteNewHead', { head: card.head }) : t('agents.decided.noteAskedAgain');
  const said = card.phase === 'answered' ? card.reply?.replace(/\s+/g, ' ').trim() : undefined;
  if (!said) return undefined;
  return t('agents.decided.quote', { text: said.length > NOTE_MAX ? said.slice(0, NOTE_MAX).replace(/\s+\S*$/, '') + '…' : said });
}

/** Whether a phase still offers the card's buttons. */
export const live = (phase: CardPhase): boolean => phase === 'idle' || phase === 'sending' || phase === 'error';

/** An outbox send's state for one reply: on its way, failed (with Retry), or gone out and waiting to land. */
function fromSend(p: CardSend, settled: 'approved' | 'denied', reply: string, label: string): CardState {
  if (p.failed) return { phase: 'error', reply, label, error: p.failed, key: p.key };
  return { phase: p.sent ? settled : 'sending', reply, label, key: p.key };
}

/**
 * A ship card's state: Shipped once its pull request is on its base branch, whatever was said about it (unless a later
 * card asked it again), Closed when GitHub closed it unlanded while it was still waiting or approved, else what the
 * transcript says, else its newest send in the outbox, else waiting on you.
 */
export function shipCard(ship: ShipRow, sends: readonly CardSend[]): CardState {
  if (ship.pull && ship.state !== 'replaced' && pullLanded(ship)) return { phase: 'shipped', pull: ship.pull };
  if (ship.pull?.state === 'closed' && (ship.state === 'open' || ship.state === 'approved')) return { phase: 'dropped', pull: ship.pull };
  if (ship.state === 'answered') return { phase: 'answered', label: CHANGES, ...(ship.said ? { reply: ship.said } : {}) };
  if (ship.state === 'closed') return { phase: 'closed', ...(ship.by ? { by: ship.by } : {}) };
  if (ship.state === 'replaced') return { phase: 'replaced', ...(ship.head ? { head: ship.head } : {}) };
  if (ship.state !== 'open') return { phase: ship.state, reply: shipReply(ship, ship.state === 'approved'), label: ship.state === 'approved' ? 'Approve' : 'Deny' };
  for (const p of [...sends].reverse()) {
    const said = shipDecision(typedText(p.text), ship);
    if (said) return fromSend(p, said, shipReply(ship, said === 'approved'), said === 'approved' ? 'Approve' : 'Deny');
  }
  return { phase: 'idle' };
}

/** A decision reply that turns the thing down: Deny's "no on <ref>", or a Captain's own option in that form. */
const declines = (reply: string): boolean => /^\s*no on\s/i.test(reply);

/** The reply a decision's choice sends: its option's, or "<ref>: <what you wrote>" under Other. */
const askReply = (ask: AskRow, chosen: string): string => ask.options.find((o) => o.label === chosen)?.reply ?? askOtherReply(ask, chosen);

/** A decision card's state: what the transcript says, else its newest send in the outbox, else waiting on you. */
export function askCard(ask: AskRow, sends: readonly CardSend[]): CardState {
  if (ask.state === 'answered') return { phase: 'answered', ...(ask.said ? { reply: ask.said } : {}) };
  if (ask.state === 'closed') return { phase: 'closed', ...(ask.by ? { by: ask.by } : {}) };
  if (ask.state === 'replaced') return { phase: 'replaced' };
  if (ask.state === 'chosen' && ask.chosen != null) {
    const reply = askReply(ask, ask.chosen);
    return { phase: declines(reply) ? 'denied' : 'approved', reply, label: ask.chosen };
  }
  for (const p of [...sends].reverse()) {
    const chosen = askDecision(typedText(p.text), ask);
    if (chosen != null) {
      const reply = askReply(ask, chosen);
      return fromSend(p, declines(reply) ? 'denied' : 'approved', reply, chosen);
    }
  }
  return { phase: 'idle' };
}

/** A short, stable hash of a string, as hex. */
function hashHex(s: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0'));
}

/**
 * The key a card's answer is sent under: the same for every press on one card where it was asked (the Captain, the
 * message that asked it, and the card), so a double click, a second press while the first is on its way, or the same
 * press on another device posts one answer, since Capy keeps one message per key. A card asked again in a later message
 * gets a new key.
 */
export const cardSendKey = (captainId: string, messageId: string, card: string): string => {
  const s = `${captainId}\n${messageId}\n${card}`;
  return `card-${hashHex(s, 1)}${hashHex(s, 2)}`;
};

/** A card as your own words can name it. */
export type NamedCard = { kind: 'ship'; repo: string; number: number; title: string } | { kind: 'ask'; key: string; ref: string; title: string };

/** Words too common to name a card: a title's lead made only of these, or starting with one, never answers it. */
const COMMON = new Set(['a', 'all', 'an', 'and', 'add', 'adds', 'card', 'cards', 'fix', 'fixes', 'for', 'from', 'in', 'it', 'its', 'make', 'new', 'no', 'of', 'ok', 'on', 'one', 'or', 'pr', 'ship', 'the', 'this', 'that', 'to', 'two', 'update', 'use', 'with', 'yes', 'yoji']);
const words = (s: string): string[] => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
const within = (hay: readonly string[], phrase: readonly string[]): boolean => phrase.length > 0 && hay.some((_, i) => phrase.every((w, j) => hay[i + j] === w));
const rare = (w: readonly string[]): boolean => w.some((x) => !COMMON.has(x) && !/^\d+$/.test(x));

/**
 * A card's names: `strong` ones answer it alone (its `repo#number` or PR link, a decision's id, a token in its title
 * that mixes letters and digits like a Savee ref, or its title's whole lead before any "(", ":" or dash), and `weak`
 * ones only when no other open card shares a weak hit (a ship card's bare "#number", the lead's first two words).
 */
function names(c: NamedCard): { strong: string[][]; weak: ((text: string, w: readonly string[]) => boolean)[] } {
  const lead = words(c.title.replace(/^\s*[\w.-]+:\s+/, '').split(/\s*(?:\(|:|\s[-–—]\s)/)[0] ?? '');
  const tokens = (c.title.match(/[A-Za-z0-9_]+/g) ?? []).filter((x) => x.length >= 5 && /[a-z]/i.test(x) && /\d/.test(x)).map(words);
  const strong = [...tokens, ...(lead.length >= 2 && lead.join(' ').length >= 10 && rare(lead) ? [lead] : [])];
  const weak: ((text: string, w: readonly string[]) => boolean)[] = [];
  const two = lead.slice(0, 2);
  if (lead.length > 2 && two.every((x) => x.length >= 3 && !COMMON.has(x) && !/^\d+$/.test(x))) weak.push((_, w) => within(w, two));
  if (c.kind === 'ship') {
    strong.push(words(`${c.repo}#${c.number}`), words(`${c.repo}/pull/${c.number}`));
    weak.push((t) => new RegExp(`(?:^|[^\\w/])#${c.number}(?!\\d)`).test(t));
  } else {
    const id = words(c.key);
    if (id.length >= 2 ? rare(id) : id.length === 1 && /[a-z]/.test(id[0]!) && /\d/.test(id[0]!) && id[0]!.length >= 5) strong.push(id);
  }
  return { strong, weak };
}

/**
 * Which of the open cards one of your messages names, by index: every card a strong name matches, plus the one card a
 * weak name matches when no other card has a weak match. A message with no name in it ("ship", "yes", "looks good")
 * names nothing.
 */
export function cardsNamed(text: string, cards: readonly NamedCard[]): number[] {
  const w = words(text), all = cards.map(names);
  const strong = all.flatMap((n, i) => (n.strong.some((p) => within(w, p)) ? [i] : []));
  const weak = all.flatMap((n, i) => (n.weak.some((f) => f(text, w)) ? [i] : []));
  return [...new Set([...strong, ...(weak.length === 1 ? weak : [])])].sort((a, b) => a - b);
}

const shipNamed = (s: ShipRow): NamedCard => ({ kind: 'ship', repo: s.repo, number: s.number, title: s.title });
const askNamed = (a: AskRow): NamedCard => ({ kind: 'ask', key: a.key, ref: a.ref, title: a.title });

/**
 * The chat's messages with every card checked against all of your messages after it in what's loaded, not just the
 * page capy:view read it with: an open card you answered later shows your answer, by its own reply or in your own
 * words (cardsNamed: a message that is no card's own reply but names it; shipFeedback: typed feedback on a ship card,
 * which shows "Changes requested"). An open card the Captain asked again in a later message (the same decision id, or
 * the same pull request) shows "Replaced" ("Superseded" at a new head) and the newer copy is the live one,
 * and one the Captain closed with a yoji:close marker shows "Closed by" `by`, the Captain's name. Nothing else closes a
 * card. A message that was only a close marker leaves the chat; messages without cards come back unchanged.
 */
export function settleCards(messages: readonly CaptainMessage[], by?: string): CaptainMessage[] {
  return closedByMarker(answeredInWords(replies(messages)), by).filter((m) => m.mine || !m.closes?.length || !!m.text || !!m.files?.length || !!m.ships?.length || !!m.asks?.length || !!m.values?.length);
}

/** Words that say nothing about which card a message is about. */
const PLAIN = new Set([...COMMON, 'about', 'also', 'any', 'anything', 'are', 'ask', 'asks', 'but', 'can', 'could', 'did', 'does', 'dont', 'feel', 'get', 'had', 'has', 'have', 'here', 'how', 'just', 'like', 'looks', 'maybe', 'more', 'need', 'not', 'now', 'our', 'please', 'really', 'should', 'some', 'still', 'than', 'then', 'there', 'they', 'think', 'too', 'very', 'was', 'what', 'when', 'where', 'which', 'why', 'will', 'would', 'you', 'your']);
/** A text's topic words: three letters or more, not PLAIN, not a number, a plural's s dropped. */
const topics = (s: string): Set<string> => new Set(words(s).filter((w) => w.length >= 3 && !PLAIN.has(w) && !/^\d+$/.test(w)).map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)));

/**
 * Which open ship card a typed message of yours that names no card is feedback on, by index, or none. Only cards it is
 * your first message since count (you haven't written since it was asked), and of those the one whose title and summary
 * share the most topic words with it, at least two and strictly more than any other. A message about something else
 * shares at most a word by chance, so it closes nothing; with two cards equally close it closes neither.
 */
export function shipFeedback(text: string, cards: readonly Pick<ShipRow, 'title' | 'summary'>[]): number | undefined {
  const said = topics(text);
  const scores = cards.map((c) => [...topics(`${c.title} ${c.summary}`)].filter((w) => said.has(w)).length);
  const best = Math.max(0, ...scores);
  return best >= 2 && scores.filter((x) => x === best).length === 1 ? scores.indexOf(best) : undefined;
}

/**
 * Each card a later message of yours answers in your own words, with what you said: the ship cards an approval you
 * typed approves (typedApproval: the ones it names by number, else the one ship card you haven't written since, when
 * there is exactly one), else one it names (cardsNamed), else the ship card it is feedback on (shipFeedback). A card
 * counts as open for a message until a copy asked again after it, so feedback that came before a re-ask still folds the
 * older card, and the newer one stays open. A ship card whose pull request GitHub has settled (`pull`) is open to none.
 */
function answeredInWords(replied: CaptainMessage[]): CaptainMessage[] {
  const until = (i: number, same: (x: CaptainMessage) => boolean) => { const k = replied.findIndex((x, n) => n > i && !x.mine && same(x)); return k < 0 ? Infinity : k; };
  const open = replied.flatMap((m, i) => [
    ...(m.ships ?? []).flatMap((s, j) => ((s.state === 'open' || s.state === 'replaced') && !s.pull ? [{ i, j, ship: true, row: s, card: shipNamed(s), until: s.state === 'open' ? Infinity : until(i, (x) => !!x.ships?.some((y) => sameShip(y, s))) }] : [])),
    ...(m.asks ?? []).flatMap((a, j) => (a.state === 'open' || a.state === 'replaced' ? [{ i, j, ship: false, row: undefined, card: askNamed(a), until: a.state === 'open' ? Infinity : until(i, (x) => !!x.asks?.some((y) => y.key === a.key)) }] : [])),
  ]);
  const said = new Map<string, string>(), approved = new Set<string>();
  const texts = replied.map((m) => (m.mine && m.text ? typedText(m.text) : ''));
  replied.forEach((_, k) => {
    const text = texts[k]!;
    if (!text || ownReply(text, replied)) return;
    const before = open.filter((c) => c.i < k && k < c.until && !said.has(`${c.i}:${c.ship}:${c.j}`));
    const fresh = before.flatMap((c) => (c.row && !texts.slice(c.i + 1, k).some(Boolean) ? [{ ...c, row: c.row }] : []));
    const typed = typedApproval(text);
    const ok = !typed ? [] : typed.refs.length ? before.filter((c) => c.row && typed.refs.some((r) => r.number === c.row!.number && (!r.repo || r.repo === c.row!.repo.toLowerCase()))) : fresh.length === 1 ? fresh : [];
    for (const c of ok) (said.set(`${c.i}:${c.ship}:${c.j}`, text), approved.add(`${c.i}:${c.ship}:${c.j}`));
    if (ok.length) return;
    const named = cardsNamed(text, before.map((c) => c.card));
    const hit = named.length ? undefined : shipFeedback(text, fresh.map((c) => c.row));
    for (const c of hit === undefined ? named.map((x) => before[x]!) : [fresh[hit]!]) said.set(`${c.i}:${c.ship}:${c.j}`, text);
  });
  if (!said.size) return replied;
  return replied.map((m, i) => {
    const ships = m.ships?.map((s, j): ShipRow => { const t = said.get(`${i}:true:${j}`); return t ? { ...s, state: approved.has(`${i}:true:${j}`) ? 'approved' : 'answered', said: t } : s; });
    const asks = m.asks?.map((a, j): AskRow => { const t = said.get(`${i}:false:${j}`); return t ? { ...a, state: 'answered', said: t } : a; });
    return ships?.some((s, j) => s !== m.ships![j]) || asks?.some((a, j) => a !== m.asks![j]) ? { ...m, ...(ships ? { ships } : {}), ...(asks ? { asks } : {}) } : m;
  });
}

/** Whether a card is the one a close marker names: a decision by its id (or the title it goes by), a ship request by its repo and number. */
const closes = (c: CardClose, card: ShipRow | AskRow): boolean =>
  'repo' in c ? 'repo' in card && c.repo.toLowerCase() === card.repo.toLowerCase() && c.number === card.number : 'key' in card && [card.key, card.ref].some((k) => k.toLowerCase() === c.id.toLowerCase());

/** Each open card a later message of the Captain's closes with a yoji:close marker, folded to "Closed by" the Captain. */
function closedByMarker(messages: CaptainMessage[], by?: string): CaptainMessage[] {
  if (!messages.some((m) => m.closes?.length)) return messages;
  return messages.map((m, i) => {
    const close = <T extends ShipRow | AskRow>(card: T): T => {
      const k = card.state === 'open' ? messages.slice(i + 1).find((x) => !x.mine && !x.from && x.closes?.some((c) => closes(c, card))) : undefined;
      return k ? { ...card, state: 'closed', ...(by ? { by } : {}), closedAt: k.at } : card;
    };
    const ships = m.ships?.map(close), asks = m.asks?.map(close);
    return ships?.some((s, j) => s !== m.ships![j]) || asks?.some((a, j) => a !== m.asks![j]) ? { ...m, ...(ships ? { ships } : {}), ...(asks ? { asks } : {}) } : m;
  });
}

/** Whether a message of yours is some card's own reply (its Approve or Deny line, an option, `<ref>:`, or ship-all), which answers only what it names that way. */
const ownReply = (text: string, messages: readonly CaptainMessage[]): boolean =>
  messages.some((m) => m.ships?.some((s) => shipDecision(text, s) !== null) || m.asks?.some((a) => askDecision(text, a) !== null));

const sameShip = (a: Pick<ShipRow, 'repo' | 'number'>, b: Pick<ShipRow, 'repo' | 'number'>): boolean => shipRef(a).toLowerCase() === shipRef(b).toLowerCase();

/** Each card checked against its own replies after it, and an open one the Captain asked again in a later message replaced by the newer copy. */
function replies(messages: readonly CaptainMessage[]): CaptainMessage[] {
  return messages.map((m, i) => {
    if (!m.ships?.length && !m.asks?.length) return m;
    const later = messages.slice(i + 1);
    const yours = later.flatMap((x) => (x.mine && x.text ? [typedText(x.text)] : [])).filter(Boolean);
    const ships = m.ships ?? [], asks = m.asks ?? [];
    const settledShips = ships.flatMap((s): ShipRow[] => {
      if (s.state !== 'open') return [s];
      const said = yours.map((t) => shipDecision(t, s)).find(Boolean);
      if (said) return [{ ...s, state: said }];
      const again = later.find((x) => !x.mine && x.ships?.some((y) => sameShip(y, s)));
      const head = again?.ships?.find((y) => sameShip(y, s))?.sha;
      return again ? [{ ...s, state: 'replaced', closedAt: again.at, ...(head && head !== s.sha ? { head } : {}) }] : [s];
    });
    const settledAsks = asks.flatMap((a): AskRow[] => {
      if (a.state !== 'open') return [a];
      const chosen = yours.map((t) => askDecision(t, a)).find((x) => x !== null);
      if (chosen != null) return [{ ...a, state: 'chosen', chosen }];
      const again = later.find((x) => !x.mine && x.asks?.some((y) => y.key === a.key));
      return again ? [{ ...a, state: 'replaced', closedAt: again.at }] : [a];
    });
    const same = settledShips.length === ships.length && settledShips.every((s, j) => s === ships[j]) && settledAsks.length === asks.length && settledAsks.every((a, j) => a === asks[j]);
    return same ? m : { ...m, ...(m.ships ? { ships: settledShips } : {}), ...(m.asks ? { asks: settledAsks } : {}) };
  });
}

/**
 * A value request card's state as the decided line draws it: Set (its word) once placed, Not now once declined,
 * Answered for a reply in your own words, else what the outbox says. The words are the card's own, in your language.
 */
export function valueCardState(row: ValueRow, sends: readonly CardSend[]): CardState {
  const v = valueCard(row, sends);
  if (v.phase === 'idle' || v.phase === 'sending' || v.phase === 'error') return { phase: v.phase, ...(v.reply ? { reply: v.reply } : {}), ...(v.error ? { error: v.error } : {}), ...(v.key ? { key: v.key } : {}) };
  if (v.phase === 'answered') return { phase: 'answered', ...(v.reply ? { reply: v.reply } : {}) };
  return { phase: v.phase === 'set' ? 'approved' : 'denied', label: t(v.phase === 'set' ? 'agents.value.set' : 'agents.value.notNow'), ...(v.reply ? { reply: v.reply } : {}) };
}
