// yoji Agent's composer attachments, shared by the Mac panel and the phone sheet: which picked files the chat's model
// takes, why Send waits, what a question carries to the server (kept on the device until it lands), and what Edit and
// Try again put back.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentMessage } from './agentClient';
import { retryOf } from './agentView';
import { CHAT_IMAGE_MAX } from './chatFiles';
import { modelAttach, modelFilesBlock, storedFiles, storedUploads, type Upload } from './uploads';

const OFF = 'Your model reads text only.';
const file = (name: string, type: string, size = 1000) => ({ name, type, size });
const chip = (u: Partial<Upload> & { name: string; type: string }): Upload => ({ id: u.name, bytes: 1000, progress: 0, ...u });

describe('what the composer takes', () => {
  it('takes images and PDFs on a model that reads both', () => {
    const picked = [file('cat.png', 'image/png'), file('brief.pdf', 'application/pdf')];
    expect(modelAttach(['image', 'pdf'], picked, OFF)).toEqual({ take: picked, refused: null });
  });

  it('refuses PDFs by name on a model that reads only images, and keeps the photos', () => {
    const r = modelAttach(['image'], [file('cat.png', 'image/png'), file('brief.pdf', 'application/pdf'), file('notes.pdf', '')], OFF);
    expect(r.take.map((f) => f.name)).toEqual(['cat.png']);
    expect(r.refused).toBe('brief.pdf can’t go to this model: it reads PNG, JPEG, GIF and WebP images.');
  });

  it('takes nothing on a model that reads text only, and says so', () => {
    expect(modelAttach([], [file('cat.png', 'image/png')], OFF)).toEqual({ take: [], refused: OFF });
  });
});

describe('why Send waits', () => {
  it('lets a composer with finished chips send', () => {
    expect(modelFilesBlock(['image'], [chip({ name: 'cat.png', type: 'image/png', fileId: 's1', progress: 1 })], OFF)).toEqual({ misfit: null, block: null });
  });

  it('waits while a chip is still uploading, and refuses one that failed', () => {
    expect(modelFilesBlock(['image'], [chip({ name: 'cat.png', type: 'image/png', stage: 'sending', progress: 0.4 })], OFF).block).toBe('Wait for the attachments to finish uploading.');
    expect(modelFilesBlock(['image'], [chip({ name: 'cat.png', type: 'image/png', error: 'cat.png didn’t upload (HTTP 500).' })], OFF).block).toBe('Remove or retry the attachments that didn’t upload.');
  });

  it('names a chip the model can no longer read, and says text only on a text-only model', () => {
    const pdf = chip({ name: 'brief.pdf', type: 'application/pdf', fileId: 's2', progress: 1 });
    expect(modelFilesBlock(['image'], [pdf], OFF)).toEqual({ misfit: pdf, block: 'brief.pdf can’t go to this model: it reads PNG, JPEG, GIF and WebP images.' });
    expect(modelFilesBlock([], [pdf], OFF)).toEqual({ misfit: pdf, block: OFF });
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
