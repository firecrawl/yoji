// yoji Agent's composer attachments, shared by the Mac panel and the phone sheet: which picked files the chat's model
// takes, why Send waits, what a question carries to the server (kept on the device until it lands), and what Edit and
// Try again put back.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentMessage } from './agentClient';
import { retryOf } from './agentView';
import { CHAT_IMAGE_MAX } from './chatFiles';
import { modelAttach, modelFilesBlock, storedFiles, storedUploads, type Upload } from './uploads';

const OFF = 'Claude Sonnet 5.5 reads only text files in this chat.';
const MODEL = 'Claude Sonnet 5.5';
const file = (name: string, type: string, size = 1000) => ({ name, type, size });
const chip = (u: Partial<Upload> & { name: string; type: string }): Upload => ({ id: u.name, bytes: 1000, progress: 0, ...u });

describe('what the composer takes', () => {
  it('takes text files, images and PDFs on a model that reads all three', () => {
    const picked = [file('cat.png', 'image/png'), file('brief.pdf', 'application/pdf'), file('plan.md', 'text/markdown')];
    expect(modelAttach(['text', 'image', 'pdf'], picked, MODEL, OFF)).toEqual({ take: picked, refused: null });
  });

  it('refuses PDFs on a model that reads only images, naming the model, and keeps the photos and text files', () => {
    const r = modelAttach(['text', 'image'], [file('cat.png', 'image/png'), file('brief.pdf', 'application/pdf'), file('notes.pdf', ''), file('notes.txt', 'text/plain')], 'llava', OFF);
    expect(r.take.map((f) => f.name)).toEqual(['cat.png', 'notes.txt']);
    expect(r.refused).toBe('brief.pdf can’t go to llava: it reads text files and PNG, JPEG, GIF and WebP images.');
  });

  it('takes a .md and other text files on a model that reads text only, whatever type the system gave them', () => {
    const picked = [file('orbit-launch-plan.md', ''), file('notes.txt', 'text/plain'), file('data.json', 'application/json'), file('rows.csv', 'text/csv'), file('app.ts', 'video/mp2t'), file('ci.yaml', 'application/octet-stream'), file('build.log', '')];
    expect(modelAttach(['text'], picked, MODEL, OFF)).toEqual({ take: picked, refused: null });
  });

  it('refuses an image on a model that reads text only, saying so, and still takes the text file', () => {
    const r = modelAttach(['text'], [file('cat.png', 'image/png'), file('plan.md', 'text/markdown')], MODEL, OFF);
    expect(r.take.map((f) => f.name)).toEqual(['plan.md']);
    expect(r.refused).toBe(OFF);
  });

  it('takes a HEIC photo, which yoji converts, on a model that reads images', () => {
    expect(modelAttach(['text', 'image'], [file('IMG_0412.HEIC', 'image/heic')], MODEL, OFF).refused).toBeNull();
  });

  it('refuses a file no model here reads, naming the model', () => {
    expect(modelAttach(['text'], [file('clip.zip', 'application/zip')], MODEL, OFF).refused).toBe('clip.zip can’t go to Claude Sonnet 5.5: it reads text files.');
  });
});

describe('why Send waits', () => {
  it('lets a composer with finished chips send', () => {
    expect(modelFilesBlock(['text', 'image'], [chip({ name: 'cat.png', type: 'image/png', fileId: 's1', progress: 1 })], MODEL, OFF)).toEqual({ misfit: null, block: null });
  });

  it('waits while a chip is still uploading, and refuses one that failed', () => {
    expect(modelFilesBlock(['text', 'image'], [chip({ name: 'cat.png', type: 'image/png', stage: 'sending', progress: 0.4 })], MODEL, OFF).block).toBe('Wait for the attachments to finish uploading.');
    expect(modelFilesBlock(['text', 'image'], [chip({ name: 'cat.png', type: 'image/png', error: 'cat.png didn’t upload (HTTP 500).' })], MODEL, OFF).block).toBe('Remove or retry the attachments that didn’t upload.');
  });

  it('names a chip the model can no longer read, and the model, and never blocks a text file', () => {
    const pdf = chip({ name: 'brief.pdf', type: 'application/pdf', fileId: 's2', progress: 1 });
    const md = chip({ name: 'plan.md', type: 'text/markdown', fileId: 's3', progress: 1 });
    expect(modelFilesBlock(['text', 'image'], [pdf], 'llava', OFF)).toEqual({ misfit: pdf, block: 'brief.pdf can’t go to llava: it reads text files and PNG, JPEG, GIF and WebP images.' });
    expect(modelFilesBlock(['text'], [pdf], MODEL, OFF)).toEqual({ misfit: pdf, block: OFF });
    expect(modelFilesBlock(['text'], [md], MODEL, OFF)).toEqual({ misfit: null, block: null });
  });

  it('keeps the chat box limit on a picture', () => {
    expect(CHAT_IMAGE_MAX).toBe(5 * 1024 * 1024);
  });
});

describe('a question with files', () => {
  it('carries only the chips that uploaded, with what Edit needs to put them back', () => {
    const list = [chip({ name: 'cat.png', type: 'image/png', fileId: 's1', bytes: 812, progress: 1 }), chip({ name: 'dog.png', type: 'image/png' })];
    const files = storedFiles(list);
    expect(files).toEqual([{ storageId: 's1', name: 'cat.png', type: 'image/png', bytes: 812 }]);
    expect(storedUploads(files)).toEqual([{ id: 's1', name: 'cat.png', type: 'image/png', bytes: 812, progress: 1, fileId: 's1' }]);
    expect(storedUploads(undefined)).toEqual([]);
  });

  it('Try again sends the question with its files', () => {
    const msg = (m: Partial<Omit<AgentMessage, '_id'>> & { _id: string; role: AgentMessage['role'] }) => ({ _creationTime: 0, chatId: 'c1', text: '', status: 'done', steps: [], cards: [], createdAt: 1, ...m }) as AgentMessage;
    const all = [
      msg({ _id: 'u1', role: 'user', text: 'What is this?', files: [{ name: 'cat.png', type: 'image/png', bytes: 812, url: 'https://x/cat' }], fileIds: ['s1'] }),
      msg({ _id: 'r1', role: 'assistant', status: 'error', text: 'The model failed' }),
    ];
    expect(retryOf(all, 'r1')).toEqual({ text: 'What is this?', context: null, files: [{ storageId: 's1', name: 'cat.png', type: 'image/png', bytes: 812 }] });
  });
});

describe('the outbox', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps a question’s files on the device and sends them with it, under its requestId', async () => {
    vi.resetModules();
    const disk = new Map<string, string>();
    const m = await import('./agentOutbox');
    m.keepAgentSends({ read: (id) => disk.get(id) ?? null, write: (id, json) => void disk.set(id, json) });
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const client = {
      connectionState: () => ({ isWebSocketConnected: true }),
      subscribeToConnectionState: () => () => undefined,
      mutation: async (ref: unknown, args: Record<string, unknown>) => (calls.push({ name: String((ref as Record<symbol, unknown>)[Symbol.for('functionName')]), args }), { chatId: 'chat1', messageId: 'r1' }),
    };
    const files = [{ storageId: 's1', name: 'cat.png', type: 'image/png', bytes: 812 }];
    m.queueAgentSend({ client: client as never }, { id: 'q1', chat: null, text: '', context: null, files });
    expect(JSON.parse(disk.get('agent.sends')!)[0]).toMatchObject({ id: 'q1', text: '', files });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([{ name: 'agent:send', args: expect.objectContaining({ text: '', requestId: 'q1', files: [{ storageId: 's1', name: 'cat.png' }] }) }]);
    m.queueAgentSend({ client: client as never }, { id: 'q2', chat: 'chat1', text: 'Thanks', context: null, files: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls[1]!.args).not.toHaveProperty('files');
    expect(m.agentOutbox().find((x) => x.id === 'q2')).not.toHaveProperty('files');
  });
});
