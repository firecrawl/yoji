// Getting any file ready to attach on the Mac, and showing it: HEIC (and AVIF for a Captain) becomes JPEG first, a
// PDF's first page becomes its thumbnail, and a file opens in the Mac's own app for its kind. The decoders load only
// when a file needs them.
import type { ReactElement } from 'react';
import { convertedName, convertsTo, fileGlyph, fileLabel, fileSize, type FileGlyph, type UploadTarget } from '../../shared/uploads';
import { Downloadable } from './download';
import type { Shown } from './Inbox';
import { bridge } from './platform';
import { toast } from './store';
import { t } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';

/** The file as it should go to the target: converted to JPEG when the target or the Mac can't use it as it is. */
export async function readyFile(target: UploadTarget | 'docs', file: File): Promise<File> {
  const to = convertsTo(target, file);
  if (!to) return file;
  const heic = !/avif/.test(file.type) && !/\.avif$/i.test(file.name);
  const jpeg = heic ? await (await import('heic-to/csp')).heicTo({ blob: file, type: to, quality: 0.9 }) : await reencode(file, to);
  return new File([jpeg], convertedName(file.name), { type: to, lastModified: file.lastModified });
}

/** Re-encodes an image Chromium can decode (AVIF) as JPEG. */
async function reencode(file: Blob, type: string): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, bitmap.width, bitmap.height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type, quality: 0.9 });
}

/** A PDF's first page as a small PNG (data URL), or null when it can't be read. */
export async function pdfThumb(source: Blob, width = 240): Promise<string | null> {
  try {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const task = pdfjs.getDocument({ data: new Uint8Array(await source.arrayBuffer()), useWasm: false });
    const doc = await task.promise;
    try {
      const page = await doc.getPage(1);
      const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport, background: '#FFFFFF' }).promise;
      return canvas.toDataURL('image/png');
    } finally {
      void task.destroy();
    }
  } catch {
    return null;
  }
}

/** Opens a file in the Mac's app for its kind; a failure is said in a toast by the caller. */
export async function openFile(name: string, from: Blob | string): Promise<string | null> {
  try {
    const local = typeof from === 'string' && from.startsWith('blob:') ? await (await fetch(from)).blob() : from;
    return await bridge.openFile(name, typeof local === 'string' ? local : await local.arrayBuffer());
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** A file card in a document or a task's notes, opened in its Mac app from its Convex storage link. */
export const openDocFile = (url: string, name: string): void => void openFile(name, url).then((failed) => failed && toast(t('agents.list.openFailed', { name, error: failed }), false, 'error'));

const TINT: Record<FileGlyph, string> = { pdf: 'var(--red)', doc: 'var(--blue, #3B82F6)', sheet: 'var(--green, #22A06B)', slides: 'var(--orange, #F97316)', archive: 'var(--text-3)', text: 'var(--text-2)', code: 'var(--text-2)', image: 'var(--text-2)', video: 'var(--text-2)', audio: 'var(--text-2)', file: 'var(--text-3)' };
/** The tile a file without a picture shows: its kind (PDF, DOCX, ZIP…) on a tint of its family's colour. */
export function FileTile({ name, type }: { name: string; type?: string }): ReactElement {
  const glyph = fileGlyph({ name, type }), ext = name.includes('.') ? name.split('.').pop()!.toUpperCase().slice(0, 4) : fileLabel({ name, type }).slice(0, 4).toUpperCase();
  return <span className="file-tile" style={{ ['--tint' as string]: TINT[glyph] }} aria-hidden="true">{ext}</span>;
}

/** A file (not a photo or video) on a sent message: its PDF first page or kind, name, and kind and size; it opens in its Mac app. */
export function SentFileChip({ name, type, bytes, page, disabled, onOpen, original = null }: { name: string; type?: string; bytes?: number; page?: string; disabled?: boolean; onOpen: () => void; original?: (() => Promise<string>) | null }): ReactElement {
  const t = useT();
  return (
    <Downloadable name={name} original={original} onOpen={onOpen}>
    <button type="button" className="ag-file doc" title={t('agents.list.openFile', { name })} aria-label={t('agents.list.openFile', { name })} disabled={disabled} onClick={onOpen}>
      {page ? <img className="up-page" src={page} alt="" /> : <FileTile name={name} type={type} />}
      <span className="up-text"><span className="lab">{name}</span><span className="up-meta">{fileLabel({ name, type })}{bytes ? ` · ${fileSize(bytes)}` : ''}</span></span>
    </button>
    </Downloadable>
  );
}

/** The images and PDFs on a message of yours in a model chat (a plain chat, yoji Agent): photos open in the lightbox, a PDF in its Mac app. */
export function SentFiles({ files, onShow, start = false }: { files: readonly { name: string; type: string; bytes?: number; url: string | null }[]; onShow: (s: Shown) => void; start?: boolean }): ReactElement {
  const t = useT();
  const pics = files.filter((f) => f.type.startsWith('image/') && f.url), images = pics.map((f) => ({ url: f.url!, name: f.name }));
  return (
    <div className={start ? 'ag-files start' : 'ag-files'}>
      {files.map((f, i) => f.type.startsWith('image/') ? (
        <button key={i} type="button" className="ag-file ag-file-pic" title={f.name} aria-label={t('agents.list.viewFile', { name: f.name })} disabled={!f.url} onClick={() => onShow({ images, start: pics.indexOf(f) })}>
          {f.url ? <img src={f.url} alt={f.name} /> : null}
        </button>
      ) : (
        <SentFileChip key={i} name={f.name} type={f.type} bytes={f.bytes} disabled={!f.url} original={f.url ? () => Promise.resolve(f.url!) : null} onOpen={() => f.url && void openFile(f.name, f.url).then((failed) => failed && toast(t('agents.list.openFailed', { name: f.name, error: failed }), false, 'error'))} />
      ))}
    </div>
  );
}
