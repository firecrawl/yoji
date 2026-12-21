import { describe, expect, it } from 'vitest';
import { sentCopies } from './integrations';
import { canvasFiles, captainFiles, CAPY_FILE_MAX, CAPY_MESSAGE_MAX, convertedName, convertsTo, fileGlyph, fileLabel, fileSize, grantUpload, hasPreview, mediaTypeOf, plainFiles, postedId, UPLOAD_MAX, uploadFailure, uploadPhase, uploadRoom, uploadsBlock, uploadStep, uploadsSummary, uploadType, withFiles, type Upload, type UploadEvent } from './uploads';
import { CANVAS, CANVAS_NAME } from './canvasAgent';

const MB = 1024 * 1024;
const up = (extra: Partial<Upload> = {}): Upload => ({ id: 'u1', name: 'a.png', type: 'image/png', bytes: 5, progress: 0, ...extra });

describe('which files a chat takes', () => {
  it('Captains: any file up to Capy’s 250 MB, typed by MIME or extension', () => {
    expect(uploadType('capy', { name: 'IMG_1.HEIC', type: '', size: 10 })).toEqual({ type: 'image/heic' });
    expect(uploadType('capy', { name: 'clip', type: 'video/webm', size: 10 })).toEqual({ type: 'video/webm' });
    expect(uploadType('capy', { name: 'x.mov', type: 'video/quicktime', size: CAPY_FILE_MAX })).toEqual({ type: 'video/quicktime' });
    expect(uploadType('capy', { name: 'x.mov', type: 'video/quicktime', size: CAPY_FILE_MAX + 1 })).toEqual({ error: 'x.mov is over the 250 MB limit for one file.' });
    expect(uploadType('capy', { name: 'notes.pdf', type: 'application/pdf', size: 10 })).toEqual({ type: 'application/pdf' });
    expect(uploadType('capy', { name: 'Q3 plan.docx', type: '', size: 10 })).toEqual({ type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    expect(uploadType('capy', { name: 'build.log', type: 'application/octet-stream', size: 10 })).toEqual({ type: 'application/octet-stream' });
    expect(uploadType('capy', { name: 'a.png', type: 'image/png', size: 0 })).toMatchObject({ error: expect.stringMatching(/empty/) });
  });
  it('Captains: at most 10 files and 2 GB on one message, said when the file that passes it is added', () => {
    const big = { bytes: 250 * MB };
    expect(uploadRoom('capy', Array(8).fill(big), { name: 'c.mov', size: 0.1 * MB })).toBeNull();
    expect(uploadRoom('capy', Array(8).fill(big), { name: 'c.mov', size: 50 * MB })).toMatch(/c\.mov would take this message’s files past 2 GB/);
    expect(uploadRoom('capy', Array(UPLOAD_MAX).fill({ bytes: 1 }), { name: 'x', size: 1 })).toMatch(/at most 10 files/);
    expect(uploadRoom(CANVAS, Array(9).fill(big), { name: 'c.mov', size: 250 * MB })).toBeNull();
    expect(CAPY_MESSAGE_MAX).toBe(2 * 1024 * MB);
  });
  it(`${CANVAS_NAME} replies: ${CANVAS_NAME}’s own types and lower limits (20 MB PDFs, 25 MB images, 250 MB videos)`, () => {
    expect(uploadType(CANVAS, { name: 'a.png', type: 'image/png', size: 25 * MB })).toEqual({ type: 'image/png' });
    expect(uploadType(CANVAS, { name: 'a.png', type: 'image/png', size: 25 * MB + 1 })).toMatchObject({ error: expect.stringMatching(/25 MB/) });
    expect(uploadType(CANVAS, { name: 'v.mp4', type: 'video/mp4', size: 250 * MB })).toEqual({ type: 'video/mp4' });
    expect(uploadType(CANVAS, { name: 'v.mp4', type: 'video/mp4', size: 250 * MB + 1 })).toMatchObject({ error: expect.stringMatching(/250 MB/) });
    expect(uploadType(CANVAS, { name: 'brief.pdf', type: 'application/pdf', size: 20 * MB })).toEqual({ type: 'application/pdf' });
    expect(uploadType(CANVAS, { name: 'brief.pdf', type: 'application/pdf', size: 20 * MB + 1 })).toMatchObject({ error: expect.stringMatching(/20 MB limit for PDFs/) });
    expect(uploadType(CANVAS, { name: 'IMG.heic', type: 'image/heic', size: 10 })).toMatchObject({ error: expect.stringMatching(/HEIC/) });
    expect(uploadType(CANVAS, { name: 'Q3 plan.docx', type: '', size: 10 })).toEqual({ error: `Q3 plan.docx can’t go to ${CANVAS_NAME}: it takes only PDFs, images (PNG, JPEG, WebP, GIF, AVIF, HEIC) and MP4 or MOV videos.` });
  });
  it('turns HEIC into JPEG everywhere, and AVIF into JPEG only for a Captain’s agent', () => {
    for (const target of [CANVAS, 'capy', 'docs'] as const) {
      expect(convertsTo(target, { name: 'IMG_0412.HEIC', type: '' })).toBe('image/jpeg');
      expect(convertsTo(target, { name: 'x', type: 'image/heif' })).toBe('image/jpeg');
      expect(convertsTo(target, { name: 'a.png', type: 'image/png' })).toBeNull();
      expect(convertsTo(target, { name: 'brief.pdf', type: 'application/pdf' })).toBeNull();
    }
    expect(convertsTo('capy', { name: 'hero.avif', type: 'image/avif' })).toBe('image/jpeg');
    expect(convertsTo(CANVAS, { name: 'hero.avif', type: 'image/avif' })).toBeNull();
    expect(convertsTo('docs', { name: 'hero.avif', type: 'image/avif' })).toBeNull();
    expect(convertedName('IMG_0412.HEIC')).toBe('IMG_0412.jpg');
    expect(convertedName('hero.avif')).toBe('hero.jpg');
    expect(convertedName('.heic')).toBe('photo.jpg');
  });
  it('GIFs and phone videos go to both backends as themselves, never converted', () => {
    for (const target of [CANVAS, 'capy'] as const) {
      expect(uploadType(target, { name: 'party.gif', type: 'image/gif', size: 24 * MB })).toEqual({ type: 'image/gif' });
      expect(uploadType(target, { name: 'party.gif', type: '', size: 10 })).toEqual({ type: 'image/gif' });
      expect(uploadType(target, { name: 'IMG_0001.MOV', type: 'video/quicktime', size: 200 * MB })).toEqual({ type: 'video/quicktime' });
      expect(uploadType(target, { name: 'IMG_0001.MOV', type: '', size: 10 })).toEqual({ type: 'video/quicktime' });
      expect(uploadType(target, { name: 'clip.mp4', type: 'video/mp4', size: 10 })).toEqual({ type: 'video/mp4' });
    }
    expect(uploadType(CANVAS, { name: 'big.gif', type: 'image/gif', size: 25 * MB + 1 })).toMatchObject({ error: expect.stringMatching(/25 MB limit for images/) });
    expect(uploadType('capy', { name: 'big.gif', type: 'image/gif', size: 25 * MB + 1 })).toEqual({ type: 'image/gif' });
  });
});

describe('how a file shows', () => {
  it('types a file by its own MIME, else its extension, else as bytes', () => {
    expect(mediaTypeOf({ name: 'a.PDF', type: '' })).toBe('application/pdf');
    expect(mediaTypeOf({ name: 'deck.key', type: 'application/octet-stream' })).toBe('application/vnd.apple.keynote');
    expect(mediaTypeOf({ name: 'a.txt', type: 'text/plain' })).toBe('text/plain');
    expect(mediaTypeOf({ name: 'Makefile', type: '' })).toBe('application/octet-stream');
    expect(mediaTypeOf({ name: 'a.png', type: 'not a type' })).toBe('image/png');
  });
  it('gives each kind its icon and label, and says sizes as people read them', () => {
    expect([fileGlyph({ name: 'a.pdf' }), fileGlyph({ name: 'a.docx' }), fileGlyph({ name: 'a.xlsx' }), fileGlyph({ name: 'a.key' }), fileGlyph({ name: 'a.zip' }), fileGlyph({ name: 'a.mov' }), fileGlyph({ name: 'a.m4a' }), fileGlyph({ name: 'a.bin' })]).toEqual(['pdf', 'doc', 'sheet', 'slides', 'archive', 'video', 'audio', 'file']);
    expect([fileLabel({ name: 'a.pdf' }), fileLabel({ name: 'a.docx' }), fileLabel({ name: 'a.key' }), fileLabel({ name: 'a.zip' }), fileLabel({ name: 'README' })]).toEqual(['PDF', 'Word', 'Keynote', 'ZIP', 'File']);
    expect([fileSize(820), fileSize(482_113), fileSize(4_200_000), fileSize(212_000_000), fileSize(2_100_000_000)]).toEqual(['1 KB', '482 KB', '4.2 MB', '212 MB', '2.1 GB']);
    expect([hasPreview({ name: 'a.pdf' }), hasPreview({ name: 'a.heic' }), hasPreview({ name: 'a.mov' }), hasPreview({ name: 'a.docx' })]).toEqual([true, true, true, false]);
  });
});

describe('sending with attachments', () => {
  it('waits for every upload and refuses to send past a failed one', () => {
    expect(uploadsBlock([])).toBeNull();
    expect(uploadsBlock([up({ fileId: 'f1', progress: 1 })])).toBeNull();
    expect(uploadsBlock([up({ fileId: 'f1' }), up({ id: 'u2', progress: 0.4 })])).toMatch(/finish uploading/);
    expect(uploadsBlock([up({ error: 'HTTP 403' }), up({ id: 'u2' })])).toMatch(/didn’t upload/);
  });
  it('passes each backend its own shape, only for uploaded files', () => {
    const list = [up({ fileId: '00000000-1111-4111-8111-000000000001' }), up({ id: 'u2', name: 'b.mov' })];
    expect(canvasFiles(list)).toEqual([{ uploadId: '00000000-1111-4111-8111-000000000001' }]);
    expect(captainFiles(list)).toEqual([{ fileId: '00000000-1111-4111-8111-000000000001', name: 'a.png' }]);
  });
  it(`keeps a sent ${CANVAS_NAME} reply with its attachment count, and still recognises it as the text you sent`, () => {
    expect(withFiles('Match this', 0)).toBe('Match this');
    expect(withFiles('Match this', 2)).toBe('Match this\n\n📎 2 attachments');
    expect(sentCopies([withFiles('Match this', 1), 'Other'], 'Match this')).toBe(1);
  });
  it(`asks the right backend for an upload: ${CANVAS_NAME} by the chip’s request id, Capy by name, type and size`, async () => {
    const calls: unknown[] = [];
    const source = {
      chatUpload: async (a: unknown) => (calls.push([CANVAS, a]), { ok: true as const, uploadId: 'up1', putUrl: 'https://agent.example/put', expiresAt: '' }),
      captainUpload: async (a: unknown) => (calls.push(['capy', a]), { fileId: 'file_1', url: 'https://capy/put', expiresAt: '' }),
      plainUpload: async () => (calls.push(['plain']), 'https://convex/upload'),
    };
    expect(await grantUpload(source, CANVAS, up({ id: 'yoji-1' }))).toEqual({ ok: true, fileId: 'up1', putUrl: 'https://agent.example/put' });
    expect(await grantUpload(source, 'capy', up())).toEqual({ ok: true, fileId: 'file_1', putUrl: 'https://capy/put' });
    expect(calls).toEqual([[CANVAS, { requestId: 'yoji-1', name: 'a.png', mimeType: 'image/png', bytes: 5 }], ['capy', { name: 'a.png', mediaType: 'image/png', sizeBytes: 5 }]]);
    const refusing = { ...source, chatUpload: async () => ({ ok: false as const, failure: { kind: 'quota' as const, message: `${CANVAS_NAME} can’t start a session.` } }) };
    expect(await grantUpload(refusing, CANVAS, up())).toEqual({ ok: false, message: `${CANVAS_NAME} can’t start a session.` });
  });
  it('sends a plain chat’s files to Convex storage by POST, reading the id from its answer, and takes only text files, images and PDFs a model reads', async () => {
    const source = { chatUpload: async () => { throw new Error('no'); }, captainUpload: async () => { throw new Error('no'); }, plainUpload: async () => 'https://convex/upload' };
    expect(await grantUpload(source, 'plain', up())).toEqual({ ok: true, postUrl: 'https://convex/upload' });
    expect(postedId('{"storageId":"kg2abc"}')).toBe('kg2abc');
    expect(postedId('not json')).toBeNull();
    expect(plainFiles([{ ...up(), fileId: 'kg2abc' }, up({ id: 'busy' })])).toEqual([{ storageId: 'kg2abc', name: 'a.png' }]);
    expect(uploadType('plain', { name: 'a.png', type: 'image/png', size: 5 })).toEqual({ type: 'image/png' });
    expect(uploadType('plain', { name: 'b.pdf', type: '', size: 5 })).toEqual({ type: 'application/pdf' });
    expect(uploadType('plain', { name: 'c.docx', type: '', size: 5 })).toEqual({ error: 'c.docx can’t go to this model: it reads text files, PNG, JPEG, GIF and WebP images and PDFs.' });
    expect(uploadType('plain', { name: 'notes.md', type: '', size: 5 })).toEqual({ type: 'text/markdown' });
    expect(uploadType('plain', { name: 'big.jpg', type: 'image/jpeg', size: 6 * 1024 * 1024 })).toEqual({ error: 'big.jpg is over the 5 MB limit for an image.' });
    expect(convertsTo('plain', { name: 'x.avif', type: 'image/avif' })).toBe('image/jpeg');
    expect(uploadRoom('plain', [{ bytes: 7 * 1024 * 1024 }], { name: 'd.pdf', size: 2 * 1024 * 1024 })).toMatch(/past 8 MB/);
  });
});

describe('an upload chip on its way up', () => {
  /** Runs events through uploadStep the way the apps apply them, as patches; answers the chip and the events that changed nothing. */
  const run = (u: Upload, events: UploadEvent[]) => {
    const dropped: UploadEvent['type'][] = [];
    for (const e of events) {
      const patch = uploadStep(u, e);
      if (patch) u = { ...u, ...patch };
      else dropped.push(e.type);
    }
    return { u, phase: uploadPhase(u), dropped };
  };
  const picked = up({ bytes: 50 * MB, stage: 'preparing' });

  it('goes preparing, starting, sending, done, and settles at full with its id', () => {
    expect(uploadPhase(picked)).toBe('preparing');
    const steps: string[] = [];
    let u = picked;
    for (const e of [{ type: 'start' }, { type: 'granted' }, { type: 'progress', sent: 10 * MB, total: 50 * MB }, { type: 'done', fileId: 'file_1', at: 7 }] as UploadEvent[]) {
      u = { ...u, ...uploadStep(u, e) };
      steps.push(`${uploadPhase(u)} ${Math.round(u.progress * 100)}`);
    }
    expect(steps).toEqual(['starting 0', 'sending 0', 'sending 20', 'done 100']);
    expect(u).toMatchObject({ fileId: 'file_1', progress: 1, uploadedAt: 7, stage: undefined });
  });

  it('only moves progress forward, by whole percents, and never shows 100% before the backend answers', () => {
    const sending = run(picked, [{ type: 'start' }, { type: 'granted' }]).u;
    expect(uploadStep(sending, { type: 'progress', sent: 0.004 * 50 * MB, total: 50 * MB })).toBeNull();
    const at40 = run(sending, [{ type: 'progress', sent: 20 * MB, total: 50 * MB }]).u;
    expect(at40.progress).toBeCloseTo(0.4);
    expect(uploadStep(at40, { type: 'progress', sent: 20.1 * MB, total: 50 * MB })).toBeNull();
    expect(uploadStep(at40, { type: 'progress', sent: 10 * MB, total: 50 * MB })).toBeNull();
    expect(uploadStep(at40, { type: 'progress', sent: 50 * MB, total: 50 * MB })).toEqual({ progress: 0.99 });
    expect(uploadStep(at40, { type: 'progress', sent: 5, total: 0 })).toBeNull();
  });

  it('drops events that come late: progress after it finished or failed, a grant after it failed, a failure after its id', () => {
    const done = run(picked, [{ type: 'start' }, { type: 'granted' }, { type: 'done', fileId: 'file_1', at: 1 }]);
    expect(run(done.u, [{ type: 'progress', sent: 1, total: 2 }, { type: 'failed', error: 'reset' }, { type: 'start' }, { type: 'granted' }]).dropped).toEqual(['progress', 'failed', 'start', 'granted']);
    const failed = run(picked, [{ type: 'start' }, { type: 'failed', error: 'offline' }]);
    expect(failed.phase).toBe('failed');
    expect(run(failed.u, [{ type: 'granted' }, { type: 'progress', sent: 1, total: 2 }, { type: 'done', fileId: 'late', at: 2 }, { type: 'failed', error: 'again' }])).toMatchObject({ phase: 'failed', dropped: ['granted', 'progress', 'done', 'failed'], u: { error: 'offline' } });
  });

  it('retries a failed chip from the start, clearing its error and progress', () => {
    const failed = run(picked, [{ type: 'start' }, { type: 'granted' }, { type: 'progress', sent: 30 * MB, total: 50 * MB }, { type: 'failed', error: 'The network connection was lost.' }]).u;
    expect(failed).toMatchObject({ error: 'The network connection was lost.', progress: expect.closeTo(0.6), stage: undefined });
    const retried = run(failed, [{ type: 'start' }]);
    expect(retried).toMatchObject({ phase: 'starting', u: { progress: 0, error: undefined } });
    expect(run(retried.u, [{ type: 'granted' }, { type: 'done', fileId: 'file_2', at: 3 }]).phase).toBe('done');
  });

  it('fails while still being prepared, when its file can’t be readied', () => {
    expect(run(picked, [{ type: 'failed', error: 'a.png couldn’t be converted to JPEG' }]).phase).toBe('failed');
  });

  it('starts over after a relaunch: a chip saved without a stage is starting, not stuck', () => {
    expect(uploadPhase(up())).toBe('starting');
    expect(uploadPhase(up({ fileId: 'f' }))).toBe('done');
    expect(uploadPhase(up({ error: 'x', stage: 'sending' }))).toBe('failed');
  });

  it('sums several chips by bytes: one big file halfway outweighs a small one not started', () => {
    const list = [up({ id: 'big', bytes: 90 * MB, stage: 'sending', progress: 0.5 }), up({ id: 'small', bytes: 10 * MB, stage: 'starting' }), up({ id: 'up', bytes: 0, fileId: 'f' }), up({ id: 'bad', bytes: 40 * MB, error: 'HTTP 500' })];
    const sum = uploadsSummary(list);
    expect(sum).toMatchObject({ busy: 2, failed: 1, done: 1 });
    expect(sum.fraction).toBeCloseTo((45 * MB + 1) / (100 * MB + 1));
    expect(sum.going).toBeCloseTo(45 / 100);
    expect(uploadsSummary([])).toEqual({ busy: 0, failed: 0, done: 0, fraction: 0, going: 0 });
  });

  it('says why an upload stopped', () => {
    expect(uploadFailure('clip.mov', { status: 413 })).toBe('clip.mov didn’t upload (413).');
    expect(uploadFailure('clip.mov', { error: 'The network connection was lost.' })).toBe('clip.mov didn’t upload: The network connection was lost.');
  });
});
