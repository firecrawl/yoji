// yoji Agent's view of the files your Captains sent you: it finds them by Captain, type, name and date, reads a PDF's
// or text file's words, and copies a file into yoji (for a link on its reply, or a document in Documents). Read-only on
// the Capy side: it lists and downloads with the same Capy connection the Captain chats use, and only for the Captains
// that connection lists as yours (the captains table capy.ts keeps in step with GET /captains), so it never reads
// anyone else's threads, and it sends nothing to a Captain.
import { CallError, type AgentCall } from '../src/shared/agent';
import { MAX_FILE_BYTES, storableType } from '../src/shared/documentContent';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalQuery, type ActionCtx } from './_generated/server';
import { capyAdapter, capyConn, capyRequest, type CapyConn } from './adapters/capy';
import { fetchBytes } from './net';
import type { StoredFile } from './agentDocuments';

/** A file on a Captain's chat as Capy's attachments list gives it (GET /threads/{id}/attachments). */
export interface CapyFile { id: string; name: string; mediaType: string; sizeBytes: number | string; title?: string; messageId: string; source: 'user' | 'assistant'; createdAt: string }
type FilePage = { items: CapyFile[]; beforeCursor?: string | null };

/** A file the agent found this turn, by its ref ("f:<captain>/<file>"). */
export interface FoundFile { ref: string; captain: { id: string; name: string }; file: CapyFile }

const PAGE = 200, PAGES = 3, CAPTAINS = 12, TEXT_CHARS = 16_000;
const ID = /^[\w-]{1,128}$/;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const nameKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const refOf = (captain: string, file: string): string => 'f:' + captain + '/' + file;
export function parseRef(ref: unknown): { captain: string; file: string } {
  const m = /^f:([\w-]{1,128})\/([\w-]{1,128})$/.exec(str(ref));
  if (!m) throw new CallError('file must be a file ref from findCaptainFiles, like f:<captain>/<file>');
  return { captain: m[1]!, file: m[2]! };
}

/** The kinds a call can filter on, by media type and file name. */
const KINDS: Record<string, (mime: string, name: string) => boolean> = {
  pdf: (m, n) => m === 'application/pdf' || /\.pdf$/i.test(n),
  image: (m) => m.startsWith('image/'),
  video: (m) => m.startsWith('video/'),
  audio: (m) => m.startsWith('audio/'),
  text: (m, n) => m.startsWith('text/') || /\.(md|txt|csv|json)$/i.test(n),
  doc: (m, n) => /word|opendocument\.text|rtf/.test(m) || /\.(docx?|odt|rtf|pages)$/i.test(n),
  sheet: (m, n) => /sheet|excel|csv/.test(m) || /\.(xlsx?|ods|csv|numbers)$/i.test(n),
  slides: (m, n) => /presentation|powerpoint/.test(m) || /\.(pptx?|odp|key)$/i.test(n),
  zip: (m, n) => /zip|compressed|x-tar|gzip/.test(m) || /\.(zip|tar|gz|tgz)$/i.test(n),
};
const kindOf = (f: CapyFile): string => Object.keys(KINDS).find((k) => k !== 'text' && KINDS[k]!(f.mediaType, f.name)) ?? (KINDS.text!(f.mediaType, f.name) ? 'text' : 'file');
const size = (b: number | string) => { const n = Number(b); return !Number.isFinite(n) ? '' : n < 1024 ? n + ' B' : n < 1024 * 1024 ? Math.round(n / 1024) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB'; };

/** Your Captains as yoji lists them (not archived), newest activity first. */
export const captains = internalQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('captains').collect()).filter((c) => c.status !== 'archived').sort((a, b) => b.lastActivityAt - a.lastActivityAt).map((c) => ({ id: c.id, name: c.name })),
});

/** The Captains a name picks: its exact name, else the ones whose name starts with it or holds it as a word. */
export function pickCaptains(all: readonly { id: string; name: string }[], name: string): { id: string; name: string }[] {
  const want = nameKey(name);
  const exact = all.filter((c) => nameKey(c.name) === want);
  if (exact.length) return exact;
  return all.filter((c) => nameKey(c.name).startsWith(want + ' ') || (' ' + nameKey(c.name) + ' ').includes(' ' + want + ' '));
}

/** One Captain's files, newest first, a page at a time until \`enough\` says stop or PAGES pages are read. */
async function filesOf(conn: CapyConn, captain: string, enough: (files: CapyFile[]) => boolean): Promise<CapyFile[]> {
  let out: CapyFile[] = [], before: string | null | undefined;
  for (let page = 0; page < PAGES; page++) {
    const r = await capyRequest<FilePage>(conn, '/threads/' + captain + '/attachments?limit=' + PAGE + (before ? '&before=' + before : ''));
    out = [...out, ...r.items];
    before = r.beforeCursor;
    if (!before || enough(out)) break;
  }
  return out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/**
 * findCaptainFiles: the files your Captains sent you (or, with mine, the ones you sent them), newest first, filtered by
 * Captain, kind, words in the name or caption, and date. Answers the text for the model and the files, by ref.
 */
export async function findFiles(ctx: ActionCtx, c: AgentCall): Promise<{ text: string; found: FoundFile[]; step: string }> {
  const a = c.args ?? {}, all = await ctx.runQuery(internal.agentFiles.captains, {});
  if (!all.length) throw new CallError('yoji lists no Captains on this Capy connection');
  const named = str(a.captain), targets = named ? pickCaptains(all, named) : all.slice(0, CAPTAINS);
  if (!targets.length) throw new CallError('no Captain named "' + named + '". Captains: ' + all.map((x) => x.name).join(', '));
  const kind = str(a.type).toLowerCase(), want = nameKey(str(a.name)).split(' ').filter(Boolean), since = str(a.since);
  if (kind && !KINDS[kind]) throw new CallError('type is one of ' + Object.keys(KINDS).join(', '));
  if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new CallError('since is a date, YYYY-MM-DD');
  const from = since ? Date.parse(since + 'T00:00:00Z') : 0, most = Math.min(20, Math.max(1, Number(a.limit) || 8));
  const source = a.mine === true ? 'user' : 'assistant';
  const fits = (f: CapyFile) => f.source === source && (!kind || KINDS[kind]!(f.mediaType, f.name)) && want.every((w) => nameKey(f.name + ' ' + (f.title ?? '')).includes(w)) && Date.parse(f.createdAt) >= from;
  const conn = await capyConn(ctx);
  const found: FoundFile[] = [];
  for (const captain of targets) {
    let files: CapyFile[];
    try {
      files = await filesOf(conn, captain.id, (got) => got.filter(fits).length >= most || got.some((f) => Date.parse(f.createdAt) < from));
    } catch (e) {
      throw new CallError('Capy didn’t list ' + captain.name + '’s files (' + (e instanceof Error ? e.message.split('\n')[0] : 'error') + '). Say you couldn’t reach it; don’t guess');
    }
    for (const f of files.filter(fits)) found.push({ ref: refOf(captain.id, f.id), captain, file: f });
  }
  found.sort((x, y) => Date.parse(y.file.createdAt) - Date.parse(x.file.createdAt));
  const shown = found.slice(0, most);
  const who = named ? targets.map((t) => t.name).join(', ') : 'your Captains';
  const lines = shown.map((x) => '- ' + x.ref + ' "' + x.file.name + '" (' + kindOf(x.file) + (size(x.file.sizeBytes) ? ', ' + size(x.file.sizeBytes) : '') + ') ' + (source === 'user' ? 'you sent ' : 'from ') + x.captain.name + ', ' + x.file.createdAt.slice(0, 16).replace('T', ' ') + ' UTC' + (x.file.title ? ': ' + x.file.title.slice(0, 120) : ''));
  return {
    text: shown.length ? 'Files ' + (source === 'user' ? 'you sent ' : 'from ') + who + ', newest first:\n' + lines.join('\n') + (found.length > most ? '\n(' + (found.length - most) + ' more; narrow it or raise limit.)' : '') : 'No ' + (kind || 'file') + 's ' + (source === 'user' ? 'you sent ' : 'from ') + who + (want.length ? ' matching "' + str(a.name) + '"' : '') + '.',
    found: shown,
    step: shown.length ? 'Found ' + shown.length + ' file' + (shown.length === 1 ? '' : 's') + ' from ' + (named ? targets.map((t) => t.name).join(', ') : 'your Captains') : 'Looked for files from ' + who + ', none matched',
  };
}

/** A file by its ref: one found this turn, else looked up on that Captain's chat; refused for a chat that isn't one of your Captains. */
async function fileFor(ctx: ActionCtx, conn: CapyConn, ref: unknown, known: readonly FoundFile[]): Promise<FoundFile> {
  const r = parseRef(ref), had = known.find((x) => x.ref === refOf(r.captain, r.file));
  if (had) return had;
  const captain = (await ctx.runQuery(internal.agentFiles.captains, {})).find((x) => x.id === r.captain);
  if (!captain) throw new CallError('that file isn’t in one of your Captains’ chats');
  const files = await filesOf(conn, captain.id, (got) => got.some((f) => f.id === r.file)).catch(() => [] as CapyFile[]);
  const file = files.find((f) => f.id === r.file);
  if (!file) throw new CallError('no such file in ' + captain.name + '’s chat; find it with findCaptainFiles');
  return { ref: refOf(captain.id, file.id), captain, file };
}

/**
 * A PDF's words, page by page, or a text file's; empty for anything else. pdf.js's in-process worker passes a transfer
 * list to structuredClone, which Convex's runtime refuses, so the PDF is read with a structuredClone that copies instead.
 */
export async function fileText(bytes: Uint8Array, mime: string, name: string): Promise<string> {
  if (KINDS.pdf!(mime, name)) {
    const clone = globalThis.structuredClone;
    globalThis.structuredClone = ((value: unknown) => clone(value)) as typeof structuredClone;
    try {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const { text } = await extractText(pdf, { mergePages: false });
      return (text as string[]).map((page, i) => (text.length > 1 ? '[Page ' + (i + 1) + ']\n' : '') + page.trim()).join('\n\n').trim();
    } finally {
      globalThis.structuredClone = clone;
    }
  }
  if (KINDS.text!(mime, name) || /json|xml|csv/.test(mime)) return new TextDecoder().decode(bytes).trim();
  return '';
}

/**
 * Downloads a Captain's file with Capy's short-lived link and copies it into yoji's storage, so it gets a link that
 * lasts (the one documents embed). With \`text\`, also its words. Refused for types a document can't hold.
 */
export async function fetchFile(ctx: ActionCtx, ref: unknown, known: readonly FoundFile[], text: boolean): Promise<{ found: FoundFile; stored: StoredFile }> {
  const conn = await capyConn(ctx), found = await fileFor(ctx, conn, ref, known), f = found.file;
  if (Number(f.sizeBytes) > MAX_FILE_BYTES) throw new CallError('"' + f.name + '" is over 50 MB, more than yoji keeps');
  if (!storableType(f.mediaType)) throw new CallError('"' + f.name + '" is a kind of file yoji doesn’t keep (web pages, SVG, XML or scripts)');
  if (!ID.test(found.captain.id) || !ID.test(f.id)) throw new CallError('that file isn’t one Capy knows');
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    const link = await capyAdapter.mediaUrl!(conn, found.captain.id, f.id);
    bytes = (await fetchBytes(link.url, {}, { name: 'Capy', timeoutMs: 60_000, maxBytes: MAX_FILE_BYTES })).body;
  } catch (e) {
    throw new CallError('Capy didn’t give the file (' + (e instanceof Error ? e.message.split('\n')[0] : 'error') + ')');
  }
  const storageId = await ctx.storage.store(new Blob([bytes], { type: f.mediaType || 'application/octet-stream' }));
  const claimed = await ctx.runMutation(internal.files.claim, { storageId: storageId as Id<'_storage'> });
  if ('refused' in claimed) throw new CallError(claimed.refused);
  let words = '';
  if (text) {
    try {
      words = await fileText(bytes, f.mediaType, f.name);
    } catch {
      words = '';
    }
  }
  return { found, stored: { url: claimed.url, name: f.name.slice(0, 300), mime: f.mediaType, size: bytes.byteLength, ...(words ? { text: words } : {}) } };
}

/** readCaptainFile: the file copied into yoji for a link on the reply, and its words for the model. */
export async function readFile(ctx: ActionCtx, c: AgentCall, known: readonly FoundFile[]): Promise<{ text: string; step: string; link: { url: string; name: string } }> {
  const { found, stored } = await fetchFile(ctx, c.args?.file, known, true);
  const words = stored.text ?? '';
  const head = '"' + stored.name + '" from ' + found.captain.name + ', ' + found.file.createdAt.slice(0, 10) + '. It is attached to your reply as a link ' + 'that opens it.';
  const body = words ? '\nIts text' + (words.length > TEXT_CHARS ? ' (the first ' + TEXT_CHARS + ' characters)' : '') + ':\n' + words.slice(0, TEXT_CHARS) : '\nIt has no text yoji can read' + (found.file.mediaType.startsWith('image/') ? ' (it is an image)' : '') + '.';
  return { text: head + body, step: 'Opened ' + stored.name + ' from ' + found.captain.name, link: { url: stored.url, name: stored.name } };
}

