// Attachments in an agent chat's composer, like Capy's: each file uploads the moment it's attached, straight
// from the device to the URL the backend grants (the agent's upload_create, or Capy's POST /files), so no
// bytes pass through Convex. A plain chat's go to Convex storage instead (plainChats:uploadUrl), since its model gets
// them with each request. Send waits until every chip has its id, and the ids go with the message.
// The Mac app, the phone app and Convex share this file.
import type { CanvasSend, CanvasSendFile, IntegrationsSource } from './integrations';
import { attachType, type AttachType } from './newChat';
import { CANVAS } from './canvasAgent';
import { CHAT_FILES_MAX, chatAccept, chatFileKind, chatFileRefusal, takesMedia, type ChatFileKind } from './chatFiles';
import { t } from './i18n';

/** Where the files go: an agent chat (a reply or a new chat), a Capy Captain, or a plain chat with a model (src/shared/chatFiles.ts). */
export type UploadTarget = typeof CANVAS | 'capy' | 'plain';

/** At most this many files per message, on both backends. */
export const UPLOAD_MAX = 10;
/** At most this many files on one message sent to a Captain through the API, which allows more than the composer offers. */
export const CAPY_SEND_MAX = 25;
const MIB = 1024 * 1024;
/** Capy's own per-file limit (POST /files takes up to 262,144,000 bytes). */
export const CAPY_FILE_MAX = 250 * MIB;
/** Capy's limit for one message's files together (POST /threads/{id}/message: "within 2 GiB"). */
export const CAPY_MESSAGE_MAX = 2048 * MIB;

/** Common types by extension, for a file the system gave no type (or only application/octet-stream). */
const BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff',
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pages: 'application/vnd.apple.pages', numbers: 'application/vnd.apple.numbers', key: 'application/vnd.apple.keynote', rtf: 'application/rtf',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', tsv: 'text/tab-separated-values', html: 'text/html', json: 'application/json', xml: 'application/xml', yaml: 'application/yaml', yml: 'application/yaml',
  zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
  psd: 'image/vnd.adobe.photoshop', ai: 'application/postscript', eps: 'application/postscript',
};
const extOf = (name: string): string => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** A file's media type: its own when the system gave a real one, else what its extension says, else application/octet-stream. */
export function mediaTypeOf(f: { name: string; type?: string | null }): string {
  const own = (f.type ?? '').toLowerCase().trim();
  if (/^[\x21-\x7e]{1,255}$/.test(own) && /^[\w.+-]+\/[\w.+-]+/.test(own) && own !== 'application/octet-stream') return own;
  return BY_EXT[extOf(f.name)] ?? 'application/octet-stream';
}

/** The pickers' filter for each target: a Captain takes any file, the agent only what upload_create takes (HEIC too, which yoji converts). */
export const UPLOAD_ACCEPT: Record<UploadTarget, string> = {
  [CANVAS]: 'application/pdf,image/png,image/jpeg,image/webp,image/gif,image/avif,image/heic,image/heif,.heic,.heif,video/mp4,video/quicktime,.mov',
  capy: '',
  plain: chatAccept(['text', 'image', 'pdf']),
};

/** What each target takes, said before you attach (the paperclip's tooltip, the attach menu) and again when a file is refused. */
export const UPLOAD_LIMITS: Record<UploadTarget, string> = {
  get capy() { return t('agents.upload.capy', { count: UPLOAD_MAX }); },
  get [CANVAS]() { return t('agents.upload.canvas', { count: UPLOAD_MAX }); },
  get plain() { return t('chats.files.limits', { count: UPLOAD_MAX }); },
};

/**
 * The type a file becomes before it goes to the target, or null to send it as it is. HEIC becomes JPEG everywhere: the
 * Mac can't draw it and the agent refuses it. AVIF becomes JPEG for a Captain, whose agent reads PNG, JPEG, GIF, WebP and
 * HEIC images but not AVIF; the agent takes AVIF as it is. `docs` is a document or a task's notes, kept in Convex storage.
 */
export function convertsTo(target: UploadTarget | 'docs', f: { name: string; type?: string | null }): 'image/jpeg' | null {
  const type = mediaTypeOf(f);
  if (type === 'image/heic' || type === 'image/heif' || type === 'image/heic-sequence' || type === 'image/heif-sequence') return 'image/jpeg';
  return (target === 'capy' || target === 'plain') && type === 'image/avif' ? 'image/jpeg' : null;
}
/** A converted file's name: IMG_0412.HEIC becomes IMG_0412.jpg. */
export const convertedName = (name: string): string => `${name.replace(/\.(heic|heif|avif)$/i, '') || 'photo'}.jpg`;

/**
 * Whether this file can go to the target, and as what type. A Captain takes any file Capy does (up to 250 MB);
 * The agent takes only PDFs, images and MP4 or MOV videos, each kind with its own lower limit, so its message says so.
 */
export function uploadType(target: UploadTarget, f: { name: string; type?: string | null; size: number }): { type: string } | { error: string } {
  if (target === CANVAS) return attachType(f);
  if (target === 'plain') {
    const type = mediaTypeOf(f), why = chatFileRefusal(['text', 'image', 'pdf'], { name: f.name, type, size: f.size });
    return why ? { error: why } : { type };
  }
  if (f.size < 1) return { error: `${f.name} is empty.` };
  if (f.size > CAPY_FILE_MAX) return { error: `${f.name} is over the 250 MB limit for one file.` };
  return { type: mediaTypeOf(f) };
}

/** Why one more file of `bytes` can't join the chips, or null: the count, and Capy's 2 GB for one message's files. */
export function uploadRoom(target: UploadTarget, list: readonly Pick<Upload, 'bytes'>[], f: { name: string; size: number }): string | null {
  if (list.length >= UPLOAD_MAX) return `Attach at most ${UPLOAD_MAX} files to one message.`;
  if (target === 'plain' && list.reduce((n, u) => n + u.bytes, 0) + f.size > CHAT_FILES_MAX) return `${f.name} would take this message’s files past ${CHAT_FILES_MAX / MIB} MB. Send it in another message.`;
  if (target === 'capy' && list.reduce((n, u) => n + u.bytes, 0) + f.size > CAPY_MESSAGE_MAX) return `${f.name} would take this message’s files past 2 GB, the most Capy takes at once. Send it in another message.`;
  return null;
}

/* ---------- how a file shows: its icon, its kind and its size ---------- */

export type FileGlyph = 'pdf' | 'doc' | 'sheet' | 'slides' | 'archive' | 'text' | 'code' | 'image' | 'video' | 'audio' | 'file';
const GLYPH_EXT: Record<string, FileGlyph> = {
  pdf: 'pdf', doc: 'doc', docx: 'doc', pages: 'doc', rtf: 'doc', odt: 'doc', xls: 'sheet', xlsx: 'sheet', numbers: 'sheet', csv: 'sheet', tsv: 'sheet', ods: 'sheet',
  ppt: 'slides', pptx: 'slides', key: 'slides', odp: 'slides', zip: 'archive', gz: 'archive', tar: 'archive', '7z': 'archive', rar: 'archive', dmg: 'archive',
  txt: 'text', md: 'text', json: 'code', xml: 'code', yaml: 'code', yml: 'code', html: 'code', css: 'code', js: 'code', ts: 'code', tsx: 'code', py: 'code', sh: 'code', swift: 'code',
};
/** Which icon a file gets. */
export function fileGlyph(f: { name: string; type?: string | null }): FileGlyph {
  const type = mediaTypeOf(f), top = type.split('/')[0];
  if (type === 'application/pdf') return 'pdf';
  if (top === 'image' || top === 'video' || top === 'audio') return top;
  return GLYPH_EXT[extOf(f.name)] ?? (top === 'text' ? 'text' : 'file');
}
const LABEL_EXT: Record<string, string> = { doc: 'Word', docx: 'Word', xls: 'Excel', xlsx: 'Excel', ppt: 'PowerPoint', pptx: 'PowerPoint', pages: 'Pages', numbers: 'Numbers', key: 'Keynote', md: 'Markdown', txt: 'Text', mov: 'MOV', jpeg: 'JPEG' };
/** A file's kind in a word or two, as a chip says it: PDF, Word, Keynote, ZIP… */
export function fileLabel(f: { name: string; type?: string | null }): string {
  const ext = extOf(f.name);
  return LABEL_EXT[ext] ?? (ext && ext.length <= 5 ? ext.toUpperCase() : mediaTypeOf(f) === 'application/pdf' ? 'PDF' : 'File');
}
/** Bytes as people read them: 820 KB, 4.2 MB, 212 MB. */
export const fileSize = (n: number): string => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);
/** Whether a file has a picture of its own to show: a photo, a video's frame, or a PDF's first page. */
export const hasPreview = (f: { name: string; type?: string | null }): boolean => ['image', 'video', 'pdf'].includes(fileGlyph(f));

/**
 * One chip in a composer. `fileId` is set once its bytes are uploaded; `progress` runs 0 to 1 until then. `stage`
 * says where a chip still on its way is (uploadPhase); a chip without one, like one put back after a relaunch, starts over.
 */
export interface Upload { id: string; name: string; type: string; bytes: number; progress: number; fileId?: string; error?: string; stage?: UploadStage }

/**
 * Where a chip is on its way up. preparing: just picked, its file being readied on the device (copied, or converted to
 * JPEG). starting: asking the backend where the bytes go. sending: the bytes going up, `progress` of them sent. done: it
 * has its id. failed: it stopped, with `error` saying why, and Retry starts it again. Removing a chip cancels it in any phase.
 */
export type UploadPhase = 'preparing' | 'starting' | 'sending' | 'done' | 'failed';
export type UploadStage = 'preparing' | 'starting' | 'sending';

export function uploadPhase(u: Pick<Upload, 'fileId' | 'error' | 'stage'>): UploadPhase {
  if (u.fileId) return 'done';
  if (u.error) return 'failed';
  return u.stage ?? 'starting';
}

/** What happens to a chip: start (its file is ready, or Retry), granted (the backend gave a URL), progress, done, failed. */
export type UploadEvent =
  | { type: 'start' }
  | { type: 'granted' }
  | { type: 'progress'; sent: number; total: number }
  | { type: 'done'; fileId: string; at: number }
  | { type: 'failed'; error: string };

/** Progress stops one step short of full until the backend answers, so a chip never reads 100% before it has its id. */
const SENT_MAX = 0.99;

/**
 * The change an event makes to a chip, or null when it makes none. Late events are dropped: a progress tick after the
 * chip finished or failed, a grant for a chip that failed meanwhile, or a failure after it has its id. Progress only
 * moves forward, in whole percents, so a fast upload doesn't redraw (and save the draft) for every packet.
 */
export function uploadStep(u: Upload, e: UploadEvent): (Partial<Upload> & { uploadedAt?: number }) | null {
  const phase = uploadPhase(u);
  switch (e.type) {
    case 'start':
      return phase === 'done' ? null : { stage: 'starting', progress: 0, error: undefined };
    case 'granted':
      return phase === 'starting' ? { stage: 'sending' } : null;
    case 'progress': {
      if (phase !== 'sending' || !(e.total > 0)) return null;
      const progress = Math.min(SENT_MAX, Math.max(0, e.sent / e.total));
      return Math.floor(progress * 100) > Math.floor(u.progress * 100) ? { progress } : null;
    }
    case 'done':
      return phase === 'starting' || phase === 'sending' ? { fileId: e.fileId, progress: 1, stage: undefined, uploadedAt: e.at } : null;
    case 'failed':
      return phase === 'done' || phase === 'failed' ? null : { error: e.error, stage: undefined };
  }
}

/**
 * A composer's chips together: how many are still going, failed or done. `fraction` is how far the message's
 * attachments are, by bytes, with the done ones counted in (the ring around Send); `going` is how far the busy ones are.
 */
export interface UploadsSummary { busy: number; failed: number; done: number; fraction: number; going: number }

export function uploadsSummary(list: readonly Upload[]): UploadsSummary {
  let busy = 0, failed = 0, done = 0, all = 0, sent = 0, busyAll = 0, busySent = 0;
  for (const u of list) {
    const phase = uploadPhase(u);
    if (phase === 'failed') {
      failed++;
      continue;
    }
    const weight = u.bytes > 0 ? u.bytes : 1, part = phase === 'done' ? 1 : phase === 'sending' ? u.progress : 0;
    all += weight;
    sent += weight * part;
    if (phase === 'done') done++;
    else {
      busy++;
      busyAll += weight;
      busySent += weight * part;
    }
  }
  return { busy, failed, done, fraction: all ? sent / all : 0, going: busyAll ? busySent / busyAll : 0 };
}

/** Why an upload stopped, in words: the status the server refused it with, or what went wrong on the way. */
export const uploadFailure = (name: string, cause: { status: number } | { error: string }): string =>
  'status' in cause ? t('agents.upload.refused', { name, status: cause.status }) : t('agents.upload.failedWhy', { name, error: cause.error });

/** Why Send must wait, or null when every attachment is up. */
export function uploadsBlock(list: readonly Upload[]): string | null {
  if (list.some((u) => u.error)) return 'Remove or retry the attachments that didn’t upload.';
  if (list.some((u) => !u.fileId)) return 'Wait for the attachments to finish uploading.';
  return null;
}

/** Which kind a picked file is to a model chat: HEIC and AVIF count as images, since yoji converts them to JPEG first. */
const pickedKind = (f: { name: string; type?: string | null }): ChatFileKind | null => (convertsTo('plain', f) ? 'image' : chatFileKind({ name: f.name, type: mediaTypeOf(f) }));

/**
 * Why a file can't go to a chat on `model` (the name of the model it runs on, as its composer shows it): `off` for an
 * image or a PDF on a model that reads only text files, else the refusal naming the model and what it reads.
 */
function modelRefusal(takes: readonly ChatFileKind[], f: { name: string; type?: string | null; size: number }, model: string, off: string): string | null {
  const kind = pickedKind(f);
  if (kind && kind !== 'text' && !takesMedia(takes)) return off;
  return kind && takes.includes(kind) ? null : chatFileRefusal(takes, { name: f.name, type: mediaTypeOf(f), size: f.size }, model);
}

/**
 * Why a model chat's composer (a plain chat's, or yoji Agent's) can't send its chips yet, or null: `misfit` is a chip
 * the model it runs on can't read (its model changed after it was attached), said with the model's name; otherwise an
 * upload that failed or is still going. Text files never misfit: every model reads them.
 */
export function modelFilesBlock(takes: readonly ChatFileKind[], list: readonly Upload[], model: string, off: string): { misfit: Upload | null; block: string | null } {
  const misfit = list.find((u) => modelRefusal(takes, { name: u.name, type: u.type, size: 1 }, model, off)) ?? null;
  return { misfit, block: misfit ? modelRefusal(takes, { name: misfit.name, type: misfit.type, size: 1 }, model, off) : uploadsBlock(list) };
}

/**
 * What a model chat's composer takes of the files a pick, a paste or a drop brought: text files on every model, and
 * images and PDFs on a model that reads them. The first file refused says why, naming the model; everything else goes
 * on to the chips, whose own checks (size, count) still apply.
 */
export function modelAttach<F extends { name: string; type: string; size: number }>(takes: readonly ChatFileKind[], files: readonly F[], model: string, off: string): { take: F[]; refused: string | null } {
  const why = files.map((f) => modelRefusal(takes, f, model, off));
  return { take: files.filter((_, i) => !why[i]), refused: why.find(Boolean) ?? null };
}

/** The paperclip's tooltip for a model chat: what the model it runs on takes, with the limits. */
export const modelLimits = (takes: readonly ChatFileKind[]): string =>
  takes.includes('pdf') ? UPLOAD_LIMITS.plain : t(takes.includes('image') ? 'chats.files.limitsImages' : 'chats.files.limitsText', { count: UPLOAD_MAX });

/** An agent message as yoji keeps it once sent: the text, and a line saying how many files went with it. */
export const withFiles = (text: string, files: number): string => (files ? `${text}\n\n📎 ${files === 1 ? '1 attachment' : `${files} attachments`}` : text);

/** A PUT knows its file's id up front; a POST to Convex storage (a plain chat's) answers with it, which postedId reads. */
export type UploadGrant = { ok: true; fileId: string; putUrl: string } | { ok: true; postUrl: string } | { ok: false; message: string };

/** The file id in Convex storage's answer to an upload POST, or null when it has none. */
export function postedId(body: string): string | null {
  try {
    const id = (JSON.parse(body) as { storageId?: unknown }).storageId;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

/** Reserves one file on the target's backend; the app then PUTs (or POSTs) the bytes to the URL itself. */
export async function grantUpload(source: Pick<IntegrationsSource, 'chatUpload' | 'captainUpload' | 'plainUpload'>, target: UploadTarget, u: Pick<Upload, 'id' | 'name' | 'type' | 'bytes'>): Promise<UploadGrant> {
  if (target === 'plain') return { ok: true, postUrl: await source.plainUpload() };
  if (target === 'capy') {
    const r = await source.captainUpload({ name: u.name, mediaType: u.type, sizeBytes: u.bytes });
    return { ok: true, fileId: r.fileId, putUrl: r.url };
  }
  const r = await source.chatUpload({ requestId: u.id, name: u.name, mimeType: u.type as AttachType, bytes: u.bytes });
  return r.ok ? { ok: true, fileId: r.uploadId, putUrl: r.putUrl } : { ok: false, message: r.failure.message };
}

/** A plain chat send's files, as plainChats:send takes them. */
export const plainFiles = (list: readonly Upload[]): { storageId: string; name: string }[] => list.flatMap((u) => (u.fileId ? [{ storageId: u.fileId, name: u.name }] : []));
/** A file in Convex storage on a question to yoji Agent, as the outbox keeps it: what send takes, and what Edit needs to put the chip back. */
export interface StoredFile { storageId: string; name: string; type: string; bytes: number }
/** A yoji Agent question's files, kept with it in the outbox until the server has it. */
export const storedFiles = (list: readonly Upload[]): StoredFile[] => list.flatMap((u) => (u.fileId ? [{ storageId: u.fileId, name: u.name, type: u.type, bytes: u.bytes }] : []));
/** A kept question's files as composer chips again, already uploaded. */
export const storedUploads = (files: readonly StoredFile[] | undefined): Upload[] =>
  (files ?? []).map((f) => ({ id: f.storageId, name: f.name, type: f.type, bytes: f.bytes, progress: 1, fileId: f.storageId }));
/** A Captain send's files, as Capy's POST /threads/{id}/message takes them. */
export const captainFiles = (list: readonly Upload[]): { fileId: string; name: string }[] => list.flatMap((u) => (u.fileId ? [{ fileId: u.fileId, name: u.name }] : []));
/** An agent reply's files as the outbox keeps them: the upload ids chat_send takes, and what Edit needs to put the chips back. */
export const outboxFiles = (list: readonly Upload[]): CanvasSendFile[] => list.flatMap((u) => (u.fileId ? [{ uploadId: u.fileId, name: u.name, type: u.type, bytes: u.bytes }] : []));
/** An outboxed reply's files as composer chips again, already uploaded. */
export const outboxUploads = (send: Pick<CanvasSend, 'files'>): Upload[] =>
  (send.files ?? []).map((f) => ({ id: f.uploadId, name: f.name ?? 'Attachment', type: f.type ?? 'image/png', bytes: f.bytes ?? 0, progress: 1, fileId: f.uploadId }));
/** An agent reply's files, as chat_send takes them. */
export const canvasFiles = (list: readonly Upload[]): { uploadId: string }[] => list.flatMap((u) => (u.fileId ? [{ uploadId: u.fileId }] : []));
