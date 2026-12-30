// Decision cards: a Captain asks you to approve something or pick between options by putting one marker per decision in
// its needs-you message, an HTML comment Capy's markdown doesn't draw:
//
//   <!-- yoji:ask {"id":"orbit-post","title":"Publish the Orbit post","summary":"One sentence.","options":[{"label":"Publish","reply":"go on orbit-post"},{"label":"Hold","reply":"no on orbit-post"}]} -->
//
// yoji draws a card for each one, and tapping an option sends its reply as your message in the Captain's chat. Without
// options the card offers Approve ("go on <id or title>") and Deny ("no on <id or title>"). The format is written up in
// the PR that added it and in the Captain drive's handoffs/ask-card-format.md.
import { shipMarkers, shipRows, typedText, type ShipRow } from './ship';
import { plainText } from './markdown';
import { valueMarkers } from './valueRequest';

/**
 * A picture on a decision card: `src` is an https URL, a Capy Drive file as `drive://<location>/<path>`, or the path of a
 * file attached to the same message, `alt` says what it shows (and stands in for it when it can't load), and `fileId`
 * is that file's copy on the Captain's message once capy:view has matched it there, which is how yoji gets a link to it.
 */
export interface AskImage { src: string; alt: string; fileId?: string; region?: AskRegion }
/**
 * The part of a picture to show, as fractions of its width and height: `[x, y, w, h]`, from its top left. It lets one
 * contact sheet stand in for each option's own frame, so a message stays under Capy's ten attachments.
 */
export type AskRegion = [number, number, number, number];
/** One choice on a decision card, what picking it does, the exact message it sends, and the picture of what it picks when the Captain gave one. */
export interface AskOption { label: string; reply: string; does?: string; image?: AskImage }
/** Where a task-style decision is done, outside yoji: a short label and an https link. */
export interface AskLink { label: string; url: string }
/**
 * One decision: `key` keeps it apart from its siblings (the marker's id or key, else its title as a slug), `ref` names it
 * in default replies (the id, else the title), and `options[0]` is the prominent one, the one the agent recommends when
 * `recommended` is set. `context` is the request's own Markdown, line breaks and lists kept. A task (`task`) is one you
 * do outside yoji: its `link` says where, `watching` what the agent watches to see it land, and its one option is Done,
 * unless the agent is watching, when there is nothing to press. `other` adds a free-text answer. Decisions in one
 * message that share a `group` (every one without a `group` shares the message's own) are asked as one card, a step
 * each in marker order, and `step` is the short name its step goes by there.
 */
export interface Ask { key: string; ref: string; title: string; summary: string; context?: string; options: AskOption[]; recommended?: boolean; task?: boolean; link?: AskLink; watching?: string; other: boolean; images?: AskImage[]; group?: string; step?: string }
/**
 * A decision where it was asked: still waiting on you, what you chose (an option's label, or what you wrote), answered in
 * your own words (`said`, your message that named it), closed by the agent or replaced by a later copy (`by` and
 * `closedAt`, as on a ShipRow).
 */
export interface AskRow extends Ask { state: 'open' | 'chosen' | 'answered' | 'closed' | 'replaced'; chosen?: string; said?: string; by?: string; closedAt?: number }

/** The most options a card shows; later ones are dropped. */
export const ASK_OPTIONS_MAX = 6;
/** The most pictures a card shows above its options; later ones are dropped. */
export const ASK_IMAGES_MAX = 6;

const MARKER = /<!--\s*yoji:ask\b([\s\S]*?)-->/g;
const CLOSE = /<!--\s*yoji:close\b([\s\S]*?)-->/g;
const one = (s: unknown): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
const same = (a: string, b: string) => one(a).toLowerCase() === one(b).toLowerCase();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const DRIVE_PATH = /^(?:~|\/home\/[^/]+|\/Users\/[^/]+)?\/\.capy\/drive\/(.+)$/;
/** A Capy Drive file as `drive://<location>/<path>` (also from its ~/.capy/drive/<location>/<path> path), or null. */
export function driveRef(src: string): { location: string; path: string } | null {
  const rest = src.startsWith('drive://') ? src.slice(8) : DRIVE_PATH.exec(src)?.[1];
  const m = rest ? /^\/*([^/]+)\/+(.+?)\/*$/.exec(rest) : null;
  return m && !m[2]!.split('/').includes('..') ? { location: m[1]!, path: m[2]! } : null;
}

const HOME = /^(?:~|\/home\/[^/]+|\/Users\/[^/]+)(?=\/)/;
/** A file path as an agent writes it when it attaches the file (`/home/user/...`, `~/...`, `/tmp/...`), with the home folder taken off so `~/x` and `/home/user/x` compare equal, or null. */
function filePath(src: string): string | null {
  if (!/^(?:~\/|\/(?!\/))\S*[^/]$/.test(src) || src.split('/').includes('..')) return null;
  return src.replace(HOME, '~');
}

/** A marker's picture, given as its src or as {src, alt}: an https URL, a drive file, or the path of a file attached to the message. Anything else is left out, and the card still shows. */
function readImage(x: unknown): AskImage | null {
  const o = typeof x === 'string' ? { src: x } : x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
  const raw = one(o?.src);
  if (!raw) return null;
  const drive = driveRef(raw);
  let src = drive ? `drive://${drive.location}/${drive.path}` : (filePath(raw) ? raw : '');
  if (!src) {
    try {
      if (new URL(raw).protocol === 'https:') src = raw;
    } catch {
      return null;
    }
  }
  if (!src) return null;
  const name = decodeURIComponent(src.split(/[?#]/)[0]!.split('/').pop() ?? '');
  const region = readRegion(o?.region);
  return { src, alt: one(o?.alt) || name || 'Image', ...(region ? { region } : {}) };
}

/** A picture's region: four numbers from 0 to 1, `[x, y, w, h]`, with some width and height, kept inside the picture. Anything else shows the whole picture. */
function readRegion(x: unknown): AskRegion | null {
  if (!Array.isArray(x) || x.length !== 4 || !x.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const [l, t] = (x as number[]).map((n) => Math.min(1, Math.max(0, n))) as [number, number];
  const w = Math.min(1 - l, x[2] as number), h = Math.min(1 - t, x[3] as number);
  return w > 0 && h > 0 ? [l, t, w, h] : null;
}

/**
 * Where a picture sits in a frame of `width` by `height` so only its region shows, filling the frame: its size and its
 * offset, in the frame's units. Without a region the picture just fills the frame.
 */
export function regionBox(region: AskRegion | undefined, width: number, height: number): { left: number; top: number; width: number; height: number } {
  if (!region) return { left: 0, top: 0, width, height };
  const [x, y, w, h] = region;
  return { left: -(x / w) * width, top: -(y / h) * height, width: width / w, height: height / h };
}

/** How wide a region is for its height, given the whole picture's shape (its width over its height). */
export const regionShape = (region: AskRegion | undefined, shape: number): number => (region ? (shape * region[2]) / region[3] : shape);

/** Approve and Deny, for a marker that names no options. */
export const defaultOptions = (ref: string): AskOption[] => [{ label: 'Approve', reply: `go on ${ref}` }, { label: 'Deny', reply: `no on ${ref}` }];

/** Done, for a task-style decision you do outside yoji. */
export const doneOption = (ref: string): AskOption => ({ label: 'Done', reply: `done on ${ref}` });

/** The most characters of a step's short name. */
export const ASK_STEP_MAX = 48;

/** The most characters of a decision's context a card keeps. */
export const ASK_CONTEXT_MAX = 4000;

/** A decision's context as Markdown: line breaks and lists kept, trailing spaces and runs of blank lines tidied, cut at ASK_CONTEXT_MAX. */
export function askContext(s: unknown): string {
  if (typeof s !== 'string') return '';
  const text = s.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > ASK_CONTEXT_MAX ? text.slice(0, ASK_CONTEXT_MAX).replace(/\s+\S*$/, '') + '…' : text;
}

const LISTED = /^\s*(?:[-*+•]|\d+[.)]|#{1,6})\s/;

/**
 * What a card shows of a decision's context while it's folded: its opening prose as one plain line (the lines before the
 * first list item or heading, else that first item), and whether the context holds more than that or more than `fit`
 * characters, so a quiet More is worth showing.
 */
export function contextLead(context: string, fit: number): { lead: string; more: boolean } {
  const lines = context.split('\n');
  const stop = lines.findIndex((l, i) => (i > 0 && !l.trim()) || LISTED.test(l));
  const head = stop === 0 ? [lines[0]!] : stop < 0 ? lines : lines.slice(0, stop);
  const lead = plainText(head.join('\n'));
  return { lead, more: lead.length > fit || plainText(context) !== lead };
}

/** A task's link: an https URL, with its label (else the URL's host). Anything else is left out. */
function readLink(x: unknown): AskLink | null {
  const o = x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : typeof x === 'string' ? { url: x } : null;
  const raw = one(o?.url);
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' ? { label: one(o?.label).slice(0, 40) || u.host, url: u.toString() } : null;
  } catch {
    return null;
  }
}

/**
 * The decisions in a message, in order. A marker that isn't valid JSON, has neither id nor title, repeats an earlier
 * decision's key, or lists options none of which has a label is skipped. A marker can also be a Capy decision request
 * as its agent sent it: `key` for `id`, `context` as Markdown, options as `{label, does}` or bare labels, `recommended`
 * as the index of the option it recommends, and `link` and `watching` for a task. An option without a reply sends
 * "<label> on <ref>"; the recommended one (else the one marked `primary`, else the first) leads.
 */
export const askMarkers = (text: string): Ask[] => readAsks(text).asks;

/** Every decision marker in a message, read: the decisions as `askMarkers` gives them, and why each broken marker was skipped. */
function readAsks(text: string): { asks: Ask[]; broken: string[] } {
  const asks: Ask[] = [], broken: string[] = [];
  for (const [whole, json] of text.matchAll(MARKER)) {
    const skip = (why: string) => broken.push(`${whole.replace(/\s+/g, ' ').slice(0, 200)}: ${why}`);
    let v: Record<string, unknown>;
    try {
      v = JSON.parse(json!.trim()) as Record<string, unknown>;
    } catch {
      skip('not JSON');
      continue;
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      skip('not a JSON object');
      continue;
    }
    const id = one(v.id) || one(v.key), title = one(v.title) || id, ref = id || title, key = id || slug(title);
    if (!key) {
      skip('neither "id" nor "title"');
      continue;
    }
    if (asks.some((a) => a.key === key)) continue;
    if (v.options !== undefined && !Array.isArray(v.options)) {
      skip('"options" isn\'t a list');
      continue;
    }
    const raw: unknown[] = Array.isArray(v.options) ? v.options : [];
    const listed = raw.flatMap((x, at): (AskOption & { primary: boolean; at: number })[] => {
      const o = typeof x === 'string' ? { label: x } : x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
      const label = one(o?.label);
      if (!o || !label) return [];
      const image = readImage(o.image), does = one(o.does);
      return [{ label, reply: one(o.reply) || `${label} on ${ref}`, ...(does ? { does } : {}), primary: o.primary === true, at, ...(image ? { image } : {}) }];
    });
    const options = listed.filter((o, i) => !listed.slice(0, i).some((p) => same(p.label, o.label) || same(p.reply, o.reply))).slice(0, ASK_OPTIONS_MAX);
    if (raw.length && !options.length) {
      skip('no option has a "label"');
      continue;
    }
    const picked = typeof v.recommended === 'number' ? options.findIndex((o) => o.at === v.recommended) : -1;
    const lead = picked >= 0 ? picked : Math.max(0, options.findIndex((o) => o.primary));
    const link = readLink(v.link), watching = one(v.watching).slice(0, 200), task = !options.length && (!!link || !!watching);
    const ordered = options.length ? [options[lead]!, ...options.filter((_, i) => i !== lead)].map(({ primary: _, at: __, ...o }) => o) : task ? (watching ? [] : [doneOption(ref)]) : defaultOptions(ref);
    const images = (Array.isArray(v.images) ? v.images : []).flatMap((x) => readImage(x) ?? []).slice(0, ASK_IMAGES_MAX);
    const context = askContext(v.context), group = one(v.group).slice(0, 80), step = one(v.step).slice(0, ASK_STEP_MAX);
    asks.push({ key, ref, title, summary: one(v.summary), ...(context ? { context } : {}), options: ordered, ...(picked >= 0 ? { recommended: true } : {}), ...(task ? { task } : {}), ...(link ? { link } : {}), ...(watching ? { watching } : {}), other: v.other === true, ...(images.length ? { images } : {}), ...(group ? { group } : {}), ...(step ? { step } : {}) });
  }
  return { asks, broken };
}

/**
 * A card the agent closes itself because it got its answer some other way, in a later message of its own:
 * `<!-- yoji:close {"id":"orbit-post"} -->` for a decision (its id), or `{"repo":"lumen/site","number":244}` for a ship request.
 */
export type CardClose = { id: string } | { repo: string; number: number };

/** Every close marker in a message, read, and why each broken one was skipped. */
export function closeMarkers(text: string): { closes: CardClose[]; broken: string[] } {
  const closes: CardClose[] = [], broken: string[] = [];
  for (const [whole, json] of text.matchAll(CLOSE)) {
    let v: Record<string, unknown> | null = null;
    try {
      v = JSON.parse(json!.trim()) as Record<string, unknown>;
    } catch {}
    const id = v && typeof v === 'object' ? one(v.id) : '', repo = v && typeof v === 'object' ? one(v.repo) : '', number = v && typeof v === 'object' ? Number(v.number) : NaN;
    if (id) closes.push({ id });
    else if (/^[\w.-]+\/[\w.-]+$/.test(repo) && Number.isInteger(number) && number > 0) closes.push({ repo, number });
    else broken.push(`${whole.replace(/\s+/g, ' ').slice(0, 200)}: ${v ? 'needs "id", or "repo" and "number"' : 'not JSON'}`);
  }
  return { closes, broken };
}

/** Why each broken yoji:ship, yoji:ask and yoji:close marker in a message was skipped, so a Captain's typo doesn't pass unnoticed. */
export const brokenMarkers = (text: string): string[] => [...shipMarkers(text).broken, ...readAsks(text).broken, ...valueMarkers(text).broken, ...closeMarkers(text).broken];

/** A message without its decision and close markers, which only yoji reads. */
export const stripAsk = (text: string): string => text.replace(MARKER, '').replace(CLOSE, '');

/** What "Other…" sends: the decision's name, a colon, and what you wrote. */
export const askOtherReply = (a: Pick<Ask, 'ref'>, answer: string): string => `${a.ref}: ${one(answer)}`;

/**
 * What one of your messages chose on a decision: an option's label, or what you wrote after "<ref>:", whether under
 * "Other…" or typed yourself (the decision named, so it answers that card even when it offers no Other…), or null.
 */
export function askDecision(text: string, a: Pick<Ask, 'ref' | 'options'>): string | null {
  const hit = a.options.find((o) => same(text, o.reply));
  if (hit) return hit.label;
  const t = one(text), head = `${one(a.ref)}:`;
  return t.toLowerCase().startsWith(head.toLowerCase()) && t.length > head.length ? t.slice(head.length).trim() : null;
}

/**
 * The decisions in a Captain message as the chat shows them, given your messages after it (oldest first). One you
 * answered shows what you chose. Every other one stays open until its own reply arrives: a message of yours about
 * something else, an answer to a sibling, or Capy no longer saying the Captain needs you doesn't close it.
 */
export function askRows(text: string, yours: readonly string[]): AskRow[] {
  const typed = yours.map(typedText).filter(Boolean);
  return askMarkers(text).map((a): AskRow => {
    const chosen = typed.map((t) => askDecision(t, a)).find((x) => x !== null);
    return chosen != null ? { ...a, state: 'chosen', chosen } : { ...a, state: 'open' };
  });
}

/** Every card under a Captain message, ship requests and decisions together, each open until its own reply arrives. */
export function decisionCards(text: string, yours: readonly string[]): { ships: ShipRow[]; asks: AskRow[] } {
  return { ships: shipRows(text, yours), asks: askRows(text, yours) };
}

/**
 * A file on a Captain message as far as card pictures go: its id, its name, the drive file it is a copy of when the
 * Captain delivered it by reference, and the path it was attached from (`sourcePath`).
 */
export interface MessageFile { fileId: string; name?: string; location?: string; path?: string; sourcePath?: string }

/**
 * A decision's pictures matched to the files on the Captain's message, so yoji can ask Capy for a link. A drive picture
 * takes the file with the same drive location and path (from its drive reference, else the drive path it was attached
 * from), else the only one with that path; a path picture takes the file attached from that path; either then falls
 * back to the only file with that name. A picture with no match stays without a fileId and shows as one that couldn't
 * load.
 */
export function linkAskImages(ask: AskRow, files: readonly MessageFile[]): AskRow {
  const lower = (s?: string) => (s ?? '').toLowerCase();
  const only = (hits: readonly MessageFile[]) => (hits.length === 1 ? hits[0] : undefined);
  const drive = (f: MessageFile) => (f.location && f.path ? { location: f.location, path: f.path } : f.sourcePath ? driveRef(f.sourcePath) : null);
  const link = (img: AskImage): AskImage => {
    if (img.fileId) return img;
    const d = driveRef(img.src), at = d ? null : filePath(img.src);
    if (!d && !at) return img;
    const name = (d ? d.path : at!).split('/').pop()!;
    const exact = d
      ? files.find((f) => lower(drive(f)?.location) === lower(d.location) && drive(f)?.path === d.path) ?? only(files.filter((f) => drive(f)?.path === d.path))
      : files.find((f) => !!f.sourcePath && filePath(f.sourcePath) === at);
    const hit = exact ?? only(files.filter((f) => f.name === name));
    return hit ? { ...img, fileId: hit.fileId } : img;
  };
  if (!ask.images && !ask.options.some((o) => o.image)) return ask;
  return { ...ask, ...(ask.images ? { images: ask.images.map(link) } : {}), options: ask.options.map((o) => (o.image ? { ...o, image: link(o.image) } : o)) };
}

/** A decision's pictures in the order the lightbox pages through them: the card's own, then each option's with the option as its caption. */
export const askPictures = (ask: Pick<Ask, 'images' | 'options'>): (AskImage & { caption?: string })[] => [...(ask.images ?? []), ...ask.options.flatMap((o) => (o.image ? [{ ...o.image, caption: o.label }] : []))];

/**
 * A message's decisions as the cards that ask them, in marker order: the ones that share a `group` together (every
 * decision without one shares the message's), each group where its first decision was. A group of one is a card of
 * its own, as before; two or more are one card with a step for each.
 */
export function askGroups<T extends Pick<Ask, 'group'>>(asks: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const a of asks) {
    const k = a.group ?? '';
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  return [...groups.values()];
}

/** What a decision's step is called: its `step`, else its title. */
export const stepName = (a: Pick<Ask, 'step' | 'title'>): string => a.step || a.title;

/**
 * Which step of a grouped card is open, given whether each step still waits on you (`open`): the one you opened (`pin`),
 * else the first that waits on you from the one you last answered (`last`) on, wrapping round, else none (-1), when all
 * are decided and each shows as its line.
 */
export function openStep(open: readonly boolean[], pin: number | null, last: number): number {
  if (pin !== null && pin >= 0 && pin < open.length) return pin;
  const n = open.length, from = Math.max(0, last);
  for (let k = 0; k < n; k++) if (open[(from + k) % n]) return (from + k) % n;
  return -1;
}
