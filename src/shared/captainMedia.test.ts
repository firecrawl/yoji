import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileKind, fileLabel, fileLink, isAudio, isMedia, lightboxPages, mediaLabel, pictureLink, showsThumb, type SentFile } from './captainMedia';

const source = { captainFileUrl: async (_id: string, fileId: string) => ({ url: `https://capy.test/${fileId}`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }) };

describe('media on your Captain messages', () => {
  it('shows every photo, GIF and video as a thumbnail, from this device or from Capy after a reload', () => {
    expect(showsThumb({ name: 'a.gif', mediaType: 'image/gif', fileId: 'f1' })).toBe(true);
    expect(showsThumb({ name: 'c.mov', mediaType: 'video/quicktime', fileId: 'f2' })).toBe(true);
    expect(showsThumb({ name: 'c.mp4', mediaType: 'video/mp4', preview: 'blob:x' })).toBe(true);
    expect(showsThumb({ name: 'notes.pdf', mediaType: 'application/pdf', fileId: 'f3' })).toBe(false);
    expect(showsThumb({ name: 'plan.docx', mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', preview: 'file:///plan.docx' })).toBe(false);
    expect(showsThumb({ name: 'c.mp4', mediaType: 'video/mp4' })).toBe(false);
  });

  it('tells audio from pictures and videos, by type or, when Capy lists none, by extension', () => {
    expect(fileKind({ name: 'a.mp3', mediaType: 'audio/mpeg' })).toBe('audio');
    expect(fileKind({ name: 'a.m4a', mediaType: 'audio/x-m4a' })).toBe('audio');
    expect(fileKind({ name: 'a.wav', mediaType: '' })).toBe('audio');
    expect(fileKind({ name: 'a.WAV', mediaType: 'application/octet-stream' })).toBe('audio');
    expect(fileKind({ name: 'a.mp4', mediaType: 'video/mp4' })).toBe('video');
    expect(fileKind({ name: 'a.mp3', mediaType: 'application/pdf' })).toBe('file');
    expect(isAudio({ name: 'a.mp3', mediaType: 'audio/mpeg' })).toBe(true);
    expect(isMedia({ name: 'a.mp3', mediaType: 'audio/mpeg' })).toBe(false);
    expect(showsThumb({ name: 'a.mp3', mediaType: 'audio/mpeg', fileId: 'x' })).toBe(false);
  });

  it('leaves audio out of the lightbox', async () => {
    const files: SentFile[] = [
      { name: 'a.mp3', mediaType: 'audio/mpeg', fileId: 'a1' },
      { name: 'v.mp4', mediaType: 'video/mp4', fileId: 'v1' },
    ];
    expect(await lightboxPages(source, 'cap2', files, 1)).toEqual({ pages: [{ url: '', video: 'https://capy.test/v1', name: 'v.mp4', original: expect.any(Function) }], start: 0 });
  });

  it('opens GIFs as images and videos as players, from Capy’s links when this device has no copy', async () => {
    const files: SentFile[] = [
      { name: 'a.gif', mediaType: 'image/gif', fileId: 'g1' },
      { name: 'notes.pdf', mediaType: 'application/pdf', fileId: 'p1' },
      { name: 'c.mov', mediaType: 'video/quicktime', fileId: 'v1' },
      { name: 'd.mp4', mediaType: 'video/mp4', fileId: 'v2', preview: 'file:///local/d.mp4' },
    ];
    const { pages, start } = await lightboxPages(source, 'cap1', files, 2);
    const original = expect.any(Function);
    expect(pages).toEqual([{ url: 'https://capy.test/g1', name: 'a.gif', original }, { url: '', video: 'https://capy.test/v1', name: 'c.mov', original }, { url: '', video: 'file:///local/d.mp4', name: 'd.mp4', original }]);
    expect(await pages[1]!.original!()).toBe('https://capy.test/v1');
    expect(start).toBe(1);
  });

  it('calls a file by the title its sender gave it, else by its file name', () => {
    expect(fileLabel({ name: 'tabs.png', title: 'A+B: tabs plus grouped by project' })).toBe('A+B: tabs plus grouped by project');
    expect(fileLabel({ name: 'tabs.png', title: '  ' })).toBe('tabs.png');
    expect(fileLabel({ name: 'IMG_4821.png' })).toBe('IMG_4821.png');
  });

  it('carries each file’s title to its lightbox page, for the name bar', async () => {
    const files: SentFile[] = [
      { name: 'tabs.png', title: ' A+B: tabs plus grouped by project ', mediaType: 'image/png', fileId: 'p1' },
      { name: 'IMG_4821.png', mediaType: 'image/png', fileId: 'p2' },
    ];
    const { pages } = await lightboxPages(source, 'cap1', files, 0);
    expect(pages.map((p) => [p.name, p.title])).toEqual([['tabs.png', 'A+B: tabs plus grouped by project'], ['IMG_4821.png', undefined]]);
    expect(pages.map(mediaLabel)).toEqual([{ title: 'A+B: tabs plus grouped by project', name: 'tabs.png' }, { title: 'IMG_4821.png' }]);
  });

  it('labels a lightbox page by its title, else its caption, else its file name', () => {
    expect(mediaLabel({ title: 'C: sidebar only', caption: 'ignored', name: 'c.png' })).toEqual({ title: 'C: sidebar only', name: 'c.png' });
    expect(mediaLabel({ caption: 'Option A · Centered card' })).toEqual({ title: 'Option A · Centered card' });
    expect(mediaLabel({ name: 'c.png' })).toEqual({ title: 'c.png' });
    expect(mediaLabel({ title: ' ', caption: '' })).toBeNull();
  });
});

describe('where a decision card picture loads from', () => {
  it('loads an https src as given, a matched file through Capy, and nothing for a drive file or path no attachment matched', async () => {
    expect(await pictureLink(source, 'cap', { src: 'https://example.com/a.png' })).toBe('https://example.com/a.png');
    expect(await pictureLink(source, 'cap', { src: 'drive://user-juniper/renders/cover.png', fileId: 'f-drive' })).toBe('https://capy.test/f-drive');
    expect(await pictureLink(source, 'cap', { src: '/home/user/.capy/work/cover-v3.png', fileId: 'f-path' })).toBe('https://capy.test/f-path');
    expect(pictureLink(source, 'cap', { src: 'drive://user-juniper/renders/cover.png' })).toBeNull();
    expect(pictureLink(source, 'cap', { src: '/home/user/.capy/work/cover-v3.png' })).toBeNull();
  });
});

describe('Capy links to Captain files', () => {
  afterEach(() => void vi.useRealTimers());

  it('hands out a link until a minute before Capy’s 10-minute signature lapses, then asks Capy again', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-11-05T22:30:00Z') });
    let n = 0;
    const capy = { captainFileUrl: async () => ({ url: `https://bucket.test/aloft.wav?sig=${++n}`, expiresAt: new Date(Date.now() + 600_000).toISOString() }) };
    expect(await fileLink(capy, 'dre', 'file_aloft')).toBe('https://bucket.test/aloft.wav?sig=1');
    await vi.advanceTimersByTimeAsync(8 * 60_000);
    expect(await fileLink(capy, 'dre', 'file_aloft')).toBe('https://bucket.test/aloft.wav?sig=1');
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await fileLink(capy, 'dre', 'file_aloft')).toBe('https://bucket.test/aloft.wav?sig=2');
    expect(n).toBe(2);
  });
});
