// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { sealedBefore } from './sealed.fixture';
import { pdfFixture } from './pdf.fixture';
import { DocumentAutosave } from '../src/shared/documentAutosave';
import { systemPrompt, TOOLS } from '../src/shared/agent';
import { documentText } from '../src/shared/documentContent';
import { PLAN_B_GOALS, PLAN_B_GOALS_BLOCKS, SEASON_PLAN, SEASON_PLAN_BLOCKS } from '../src/shared/agentDocuments.fixture';

const replies: string[] = [];
vi.mock('./ai', async (orig) => ({
  ...(await orig<typeof import('./ai')>()),
  generate: vi.fn(async () => ({ text: replies.shift() ?? '{"reply": "Done."}', claude: true, finish: 'stop', cost: 0 })),
}));

// convex-test keeps no media type for a stored blob, which files:claim needs; the real claim is tested in files.test.ts.
vi.mock('./files', async (orig) => {
  const real = await orig<typeof import('./files')>();
  const { internalMutation } = await import('./_generated/server');
  const { v } = await import('convex/values');
  return { ...real, claim: internalMutation({ args: { storageId: v.id('_storage') }, handler: async (ctx, { storageId }) => ({ url: (await ctx.storage.getUrl(storageId))! }) }) };
});

const modules = import.meta.glob('./**/*.ts');
const call = (tool: string, args: Record<string, unknown>) => JSON.stringify({ calls: [{ tool, args }] });
const calls = (...cs: [string, Record<string, unknown>][]) => JSON.stringify({ calls: cs.map(([tool, args]) => ({ tool, args })) });
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const head = (text: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
const doc = (...blocks: object[]) => JSON.stringify({ type: 'doc', content: blocks });
const LAUNCH = doc(head('Launch plan', 1), para('Ship the Hollow Pine teaser on Friday.'), head('Timeline'), para('Teaser Friday, film Monday.'), head('Owners'), para('Odette writes, Bram cuts.'));

afterEach(() => {
  replies.length = 0;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  const folder = await t.mutation(api.documents.createFolder, { name: 'Field notes' });
  const launch = await t.mutation(api.documents.create, { title: 'Launch plan', content: LAUNCH });
  const moss = await t.mutation(api.documents.create, { title: 'Moss survey', content: doc(para('Plot 4 counts rose again.')), folderId: folder });
  return { t, folder, launch, moss, get: (id: string) => t.query(api.documents.get, { id }) };
}

async function ask(t: ReturnType<typeof convexTest>, text: string, chatId?: string) {
  const sent = await t.mutation(api.agent.send, { text, today: '2026-12-08', timezone: 'America/New_York', ...(chatId ? { chatId } : {}) });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const msgs = await t.query(api.agent.messages, { chatId: sent.chatId });
  return { ...sent, reply: msgs.find((m) => m._id === sent.messageId)! };
}

/** The model's prompt for a turn, from the mocked generate's calls. */
async function prompts() {
  const { generate } = await import('./ai');
  return (generate as unknown as { mock: { calls: [unknown, { role: string; content: string }[]][] } }).mock.calls.map((c) => c[1]);
}

describe('yoji Agent reads your Documents', () => {
  it('lists folders and documents, searches titles and text, and reads a document as numbered blocks', async () => {
    vi.useFakeTimers();
    const { t, launch, moss } = await setup();
    replies.push(calls(['listDocuments', {}], ['findDocuments', { text: 'plot counts' }], ['findDocuments', { text: 'launch' }]), call('getDocument', { doc: 'launch plan' }), JSON.stringify({ reply: 'Found it.', sources: [launch] }));
    const { reply } = await ask(t, 'what is in my launch plan doc?');
    const seen = (await prompts()).at(-1)!.map((m) => m.content).join('\n');
    expect(seen).toContain('Folders: “Field notes”');
    expect(seen).toContain('“Moss survey” [' + moss + '] in Field notes');
    expect(seen).toContain('Plot 4 counts rose again.');
    expect(seen).toContain('“Launch plan” [' + launch + '] at the top level');
    expect(seen).toContain('[2] ## Timeline');
    expect(seen).toContain('[5] Odette writes, Bram cuts.');
    expect(reply.steps).toEqual(['Listed 2 documents', 'Found “Moss survey”', 'Found “Launch plan”', 'Read “Launch plan”']);
    expect(reply.sources).toEqual([{ kind: 'doc', id: launch, label: 'Launch plan' }]);
    expect(reply.cards).toEqual([]);
  });
});

describe('yoji Agent edits your Documents', () => {
  it('appends to a section by its heading at once, as a new revision marked as its edit, and Undo takes it back', async () => {
    vi.useFakeTimers();
    const { t, launch, get } = await setup();
    replies.push(call('editDocument', { doc: launch, action: 'insertAfter', heading: 'Timeline', markdown: '- Recap on the 14th' }), '{"reply": "Added it."}');
    const { reply, messageId } = await ask(t, 'add a recap on the 14th to the launch plan timeline');
    const after = (await get(launch))!;
    expect(after).toMatchObject({ revision: 1, editedBy: 'agent' });
    expect(documentText(after.content)).toContain('Teaser Friday, film Monday. Recap on the 14th Owners');
    expect(reply.cards[0]).toMatchObject({ state: 'applied', kind: 'edit', undoable: true, lines: [{ doc: launch, label: 'Launch plan', text: 'Added 1 block at the end of “Timeline”' }] });
    expect((await t.query(api.documents.list, {})).find((d) => d._id === launch)).toMatchObject({ editedBy: 'agent', revision: 1 });
    await t.mutation(api.agent.undoCard, { messageId, cardId: reply.cards[0]!.id });
    const undone = (await get(launch))!;
    expect(undone.content).toBe(LAUNCH);
    expect(undone.revision).toBe(2);
    expect(undone.editedBy).toBeUndefined();
  });

  it('keeps the agent credit when your editor only adds an empty line at the end, and drops it once you change anything', async () => {
    vi.useFakeTimers();
    const { t, launch, get } = await setup();
    replies.push(call('editDocument', { doc: launch, action: 'append', markdown: 'Wrap party Saturday.' }), '{"reply": "Added it."}');
    await ask(t, 'add the wrap party to the launch plan');
    const edited = (await get(launch))!, blocks = JSON.parse(edited.content);
    blocks.content.push({ type: 'paragraph' });
    await t.mutation(api.documents.update, { id: launch, title: edited.title, content: JSON.stringify(blocks), revision: edited.revision });
    expect((await get(launch))!).toMatchObject({ revision: 2, editedBy: 'agent' });
    blocks.content[1] = para('Ship the Hollow Pine teaser on Saturday.');
    await t.mutation(api.documents.update, { id: launch, title: edited.title, content: JSON.stringify(blocks), revision: 2 });
    expect((await get(launch))!.editedBy).toBeUndefined();
  });

  it("takes back only its own edit on Undo, keeping what you typed in that document since", async () => {
    vi.useFakeTimers();
    const { t, launch, get } = await setup();
    replies.push(call('editDocument', { doc: launch, action: 'append', markdown: 'Risks: rain on Friday.' }));
    const { reply, messageId } = await ask(t, 'append a risk about rain');
    const agent = (await get(launch))!;
    const mine = JSON.parse(agent.content);
    mine.content[1] = para('Ship the Hollow Pine teaser on Saturday.');
    await t.mutation(api.documents.update, { id: launch, title: agent.title, content: JSON.stringify(mine), revision: agent.revision });
    expect((await get(launch))!.editedBy).toBeUndefined();
    await t.mutation(api.agent.undoCard, { messageId, cardId: reply.cards[0]!.id });
    const text = documentText((await get(launch))!.content);
    expect(text).toContain('teaser on Saturday');
    expect(text).not.toContain('Risks: rain');
  });

  it('needs a read this turn for block numbers, and merges its edit into a version you saved after it read', async () => {
    vi.useFakeTimers();
    const { t, launch, get } = await setup();
    replies.push(call('editDocument', { doc: launch, action: 'replaceBlocks', block: 5, markdown: 'Odette and Wren write.' }), '{"reply": "Read it first."}');
    expect((await ask(t, 'change block 5')).reply.cards).toEqual([]);
    expect(JSON.stringify((await prompts()).at(-1))).toContain('block numbers come from getDocument');
    replies.push(call('getDocument', { doc: launch }), call('editDocument', { doc: launch, action: 'replaceBlocks', block: 5, markdown: 'Odette and Wren write, Bram cuts.' }));
    const { generate } = await import('./ai');
    const real = (generate as unknown as { getMockImplementation: () => (...a: unknown[]) => Promise<unknown> }).getMockImplementation()!;
    let saved = false;
    (generate as unknown as { mockImplementation: (f: (...a: unknown[]) => Promise<unknown>) => void }).mockImplementation(async (...a: unknown[]) => {
      if (!saved && replies.length === 1) {
        saved = true;
        const cur = (await get(launch))!, edited = JSON.parse(cur.content);
        edited.content[1] = para('Ship the Hollow Pine teaser on Saturday.');
        await t.mutation(api.documents.update, { id: launch, title: cur.title, content: JSON.stringify(edited), revision: cur.revision });
      }
      return real(...a);
    });
    await ask(t, 'read the launch plan and make Wren a writer too');
    (generate as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation(real);
    const text = documentText((await get(launch))!.content);
    expect(text).toContain('teaser on Saturday');
    expect(text).toContain('Odette and Wren write, Bram cuts.');
    expect(text).not.toContain('Odette writes, Bram cuts.');
    expect((await get(launch))!.revision).toBe(2);
  });

  it('puts an appended section above the empty line you added at the end after it read, not below it', async () => {
    vi.useFakeTimers();
    const { t, launch, get } = await setup();
    replies.push(call('getDocument', { doc: launch }), call('editDocument', { doc: launch, action: 'append', markdown: '## Risks\n\nRain on Friday.' }));
    const { generate } = await import('./ai');
    const real = (generate as unknown as { getMockImplementation: () => (...a: unknown[]) => Promise<unknown> }).getMockImplementation()!;
    let saved = false;
    (generate as unknown as { mockImplementation: (f: (...a: unknown[]) => Promise<unknown>) => void }).mockImplementation(async (...a: unknown[]) => {
      if (!saved && replies.length === 1) {
        saved = true;
        const cur = (await get(launch))!, edited = JSON.parse(cur.content);
        edited.content[1] = para('Ship the Hollow Pine teaser on Saturday.');
        edited.content.push({ type: 'paragraph' });
        await t.mutation(api.documents.update, { id: launch, title: cur.title, content: JSON.stringify(edited), revision: cur.revision });
      }
      return real(...a);
    });
    await ask(t, 'add a Risks section to the launch plan');
    (generate as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation(real);
    const blocks = JSON.parse((await get(launch))!.content).content;
    expect(blocks[1]).toEqual(para('Ship the Hollow Pine teaser on Saturday.'));
    expect(blocks.slice(-4)).toEqual([para('Odette writes, Bram cuts.'), head('Risks'), para('Rain on Friday.'), { type: 'paragraph' }]);
  });

  it('creates, renames and moves documents, makes folders and sub-pages, and Undo takes all of it back', async () => {
    vi.useFakeTimers();
    const { t, launch, moss, get } = await setup();
    replies.push(calls(['createFolder', { name: 'Launches' }], ['moveDocument', { doc: launch, folder: 'Launches' }], ['renameDocument', { doc: moss, title: 'Moss survey 2026' }], ['createDocument', { title: 'Shot list', markdown: '# Shot list\n- Pine ridge at dawn', parent: launch }]), '{"reply": "Done."}');
    const { reply, messageId } = await ask(t, 'make a Launches folder, put the launch plan in it, rename the moss doc to Moss survey 2026 and start a shot list under the launch plan');
    const folders = await t.query(api.documents.folders, {}), launches = folders.find((f) => f.name === 'Launches')!;
    const list = await t.query(api.documents.list, {});
    const shot = list.find((d) => d.title === 'Shot list')!;
    expect((await get(launch))!.folderId).toBe(launches._id);
    expect((await get(moss))!.title).toBe('Moss survey 2026');
    expect(shot).toMatchObject({ parentId: launch, folderId: launches._id, editedBy: 'agent' });
    expect((await get(launch))!.content).toContain('"docId":"' + shot._id + '"');
    expect(reply.cards[0]!.lines.map((l) => l.text)).toEqual(['Folder Launches', 'Folder', 'Title', 'Shot list']);
    await t.mutation(api.agent.undoCard, { messageId, cardId: reply.cards[0]!.id });
    expect((await t.query(api.documents.folders, {})).map((f) => f.name)).toEqual(['Field notes']);
    expect((await get(launch))!).toMatchObject({ content: LAUNCH });
    expect((await get(launch))!.folderId).toBeUndefined();
    expect((await get(moss))!.title).toBe('Moss survey');
    expect((await t.query(api.documents.list, {})).map((d) => d.title).sort()).toEqual(['Launch plan', 'Moss survey']);
  });

  it('never deletes without Delete on the card: a delete is a proposal, Apply deletes, Undo brings it back', async () => {
    vi.useFakeTimers();
    const { t, moss, get } = await setup();
    replies.push(call('deleteDocument', { doc: 'Moss survey' }), '{"reply": "Delete it from the card."}');
    const { reply, messageId } = await ask(t, 'delete the moss survey doc');
    expect(reply.cards[0]).toMatchObject({ kind: 'delete', state: 'proposed', lines: [{ doc: moss, text: 'Moss survey' }] });
    expect(await get(moss)).not.toBeNull();
    replies.push(calls(['deleteDocument', { doc: moss }], ['renameDocument', { doc: 'Launch plan', title: 'x' }]));
    expect(JSON.stringify((await ask(t, 'and rename', reply.chatId)).reply.cards)).toBe('[]');
    await t.mutation(api.agent.applyCard, { messageId, cardId: reply.cards[0]!.id, skip: [] });
    expect(await get(moss)).toBeNull();
    await t.mutation(api.agent.undoCard, { messageId, cardId: reply.cards[0]!.id });
    expect((await t.query(api.documents.list, {})).find((d) => d.title === 'Moss survey')).toBeTruthy();
  });
});

describe('an agent edit and an open editor', () => {
  it('refuses a save from a stale draft, so neither a Mac autosave nor a phone post overwrites the agent edit', async () => {
    vi.useFakeTimers();
    const { t, launch, get } = await setup();
    replies.push(call('editDocument', { doc: launch, action: 'append', markdown: 'Agent line.' }));
    await ask(t, 'append agent line');
    const stale = JSON.parse(LAUNCH);
    stale.content[5] = para('Odette writes, Bram cuts, Juno grades.');
    await expect(t.mutation(api.documents.update, { id: launch, title: 'Launch plan', content: JSON.stringify(stale), revision: 0 })).rejects.toThrow('changed in another window');
    expect(documentText((await get(launch))!.content)).toContain('Agent line.');
  });

  it('merges your unsaved typing with the agent edit when it lands, keeping both where you typed in the block it changed', async () => {
    vi.useFakeTimers();
    const { t, launch, get } = await setup();
    const opened = (await get(launch))!;
    const save = new DocumentAutosave({ title: opened.title, content: opened.content }, opened.revision, (draft, revision) => t.mutation(api.documents.update, { id: launch, ...draft, revision }), () => {}, 700);
    const typing = JSON.parse(LAUNCH);
    typing.content[3] = para('Teaser Friday, film Monday, grade Tuesday.');
    typing.content[1] = para('Ship the Hollow Pine teaser on Friday at noon.');
    replies.push(call('getDocument', { doc: launch }), call('editDocument', { doc: launch, action: 'replaceBlocks', block: 3, markdown: 'Teaser Friday, film Tuesday.' }));
    await ask(t, 'move filming to tuesday');
    save.change({ title: 'Launch plan', content: JSON.stringify(typing) });
    const flushing = save.flush();
    await vi.runAllTimersAsync();
    await flushing;
    const server = (await get(launch))!;
    expect(save.receiveRemote({ title: server.title, content: server.content }, server.revision)).toMatchObject({ kept: 1 });
    await vi.runAllTimersAsync();
    await save.flush();
    const text = documentText((await get(launch))!.content);
    expect(text).toContain('teaser on Friday at noon.');
    expect(text).toContain('Teaser Friday, film Tuesday.');
    expect(text).toContain('Teaser Friday, film Monday, grade Tuesday.');
    expect((await get(launch))!.revision).toBe(2);
  });
});

describe("yoji Agent's reach", () => {
  it('runs only for the signed-in owner, and its Documents tools are internal functions no app can call', async () => {
    vi.stubEnv('YOJI_DEV_OPEN', '');
    const t = convexTest(schema, modules);
    const { owner, stranger } = await t.run(async (ctx) => {
      const owner = await ctx.db.insert('users', { email: 'owner@example.com' }), stranger = await ctx.db.insert('users', { email: 'x@example.com' });
      await ctx.db.insert('owner', { userId: owner, at: 0 });
      const s = (userId: typeof owner) => ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 1e9 });
      return { owner: { userId: owner, session: await s(owner) }, stranger: { userId: stranger, session: await s(stranger) } };
    });
    const as = (u: { userId: string; session: string }) => t.withIdentity({ subject: u.userId + '|' + u.session });
    await expect(as(stranger).mutation(api.agent.send, { text: 'list my docs', today: '2026-12-08', timezone: 'UTC' })).rejects.toThrow('Sign in to yoji');
    await expect(t.mutation(api.agent.send, { text: 'list my docs', today: '2026-12-08', timezone: 'UTC' })).rejects.toThrow('Sign in to yoji');
    await expect(as(stranger).query(api.documents.list, {})).rejects.toThrow('Sign in to yoji');
    expect(await as(owner).query(api.documents.list, {})).toEqual([]);
    for (const mod of [await import('./agentDocuments'), await import('./agentFiles')]) {
      const registered = Object.values(mod).filter((f): f is { isInternal?: boolean; isPublic?: boolean } => !!f && (typeof f === 'object' || typeof f === 'function') && ('isQuery' in f || 'isMutation' in f || 'isAction' in f));
      expect(registered.length).toBeGreaterThan(0);
      for (const f of registered) expect([f.isInternal, f.isPublic]).toEqual([true, undefined]);
    }
    expect(Object.keys(await import('./agentDocuments')).filter((k) => ['list', 'search', 'read'].includes(k)).sort()).toEqual(['list', 'read', 'search']);
  });

  it('only changes Documents when asked: the instructions say so, and an edit after reading outside text waits for Apply', () => {
    const prompt = systemPrompt('2026-12-08', 'UTC', 'Odette');
    expect(prompt).toContain('Change a document only when Odette asks you to in this conversation');
    expect(prompt).toContain('Never edit, tidy, rename, move or delete a document on your own initiative');
    expect(TOOLS.find((x) => x.name === 'deleteDocument')!.doc).toContain('Only when {me} asks');
    expect(TOOLS.filter((x) => x.group === 'documents').map((x) => x.name)).toEqual(['listDocuments', 'findDocuments', 'getDocument', 'createDocument', 'editDocument', 'renameDocument', 'moveDocument', 'createFolder', 'deleteDocument']);
    expect(prompt).not.toContain('findCaptainFiles');
    expect(systemPrompt('2026-12-08', 'UTC', 'Odette', { captains: true })).toContain('These tools never send anything to a Captain.');
  });
});

/** A Capy with Juniper's chat holding a PDF, a photo and a file Juniper got from you; records every path asked. */
function capy() {
  const paths: string[] = [];
  const pdf = pdfFixture([['Q3 field notes', 'Moss counts rose on plots 2 and 4.'], ['Next: resurvey the north ridge in March.']], 'Q3 field notes');
  const files = [
    { id: 'file_pdf', name: 'Q3 field notes.pdf', mediaType: 'application/pdf', sizeBytes: pdf.byteLength, title: 'The field notes you asked for', messageId: 'M2', source: 'assistant', createdAt: '2026-12-07T18:00:00.000Z' },
    { id: 'file_png', name: 'ridge.png', mediaType: 'image/png', sizeBytes: 2048, messageId: 'M1', source: 'assistant', createdAt: '2026-12-06T18:00:00.000Z' },
    { id: 'file_mine', name: 'brief.pdf', mediaType: 'application/pdf', sizeBytes: 900, messageId: 'M0', source: 'user', createdAt: '2026-12-05T18:00:00.000Z' },
  ];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    paths.push(url.pathname);
    if (url.hostname === 'files.capy.invalid') return new Response(pdf, { status: 200, headers: { 'content-type': 'application/pdf' } });
    if (url.pathname === '/api/v1/threads/cap_juniper/attachments') return Response.json({ items: files, cursor: null, beforeCursor: null });
    if (url.pathname === '/api/v1/threads/cap_bramble/attachments') return Response.json({ items: [], cursor: null, beforeCursor: null });
    if (url.pathname === '/api/v1/threads/cap_juniper/attachments/file_pdf/download') return Response.json({ url: 'https://files.capy.invalid/q3.pdf', expiresAt: '2026-12-09T00:00:00Z' });
    return new Response('', { status: 404 });
  }));
  return paths;
}

async function withCaptains() {
  vi.stubEnv('CAPY_API_URL', 'https://capy.invalid/api/v1');
  const s = await setup();
  const captain = (id: string, name: string, lastActivityAt: number) => ({ id, name, color: '#5AAB6B', avatar: { emoji: '🌲' }, status: 'idle' as const, needsYou: false, crewNeedsYou: 0, crewCount: 0, unread: false, lastActivityAt });
  await s.t.run(async (ctx) => {
    await ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 });
    await ctx.db.insert('captains', captain('cap_juniper', 'Juniper', 2));
    await ctx.db.insert('captains', captain('cap_bramble', 'Bramble', 1));
  });
  return s;
}

describe('yoji Agent fetches files your Captains sent', () => {
  it('finds the PDF Juniper sent, reads its text, and links it on the reply without sending anything to Capy', async () => {
    vi.useFakeTimers();
    const { t } = await withCaptains(), paths = capy();
    replies.push(call('findCaptainFiles', { captain: 'juniper', type: 'pdf' }), call('readCaptainFile', { file: 'f:cap_juniper/file_pdf' }), '{"reply": "Juniper\'s Q3 notes say moss rose on plots 2 and 4."}');
    const { reply } = await ask(t, 'get the PDF Juniper sent me and summarize it');
    const seen = (await prompts()).at(-1)!.map((m) => m.content).join('\n');
    expect(seen).toContain('- f:cap_juniper/file_pdf "Q3 field notes.pdf" (pdf');
    expect(seen).not.toContain('ridge.png');
    expect(seen).not.toContain('brief.pdf');
    expect(seen).toContain('Moss counts rose on plots 2 and 4.');
    expect(seen).toContain('[Page 2]\nNext: resurvey the north ridge in March.');
    expect(reply.steps).toEqual(['Found 1 file from Juniper', 'Opened Q3 field notes.pdf from Juniper']);
    expect(reply.sources?.[0]).toMatchObject({ kind: 'url', label: 'Q3 field notes.pdf' });
    expect(paths.filter((p) => p.startsWith('/api/v1/')).every((p) => p.startsWith('/api/v1/threads/cap_juniper/attachments'))).toBe(true);
  });

  it('saves the file into Documents as a document holding it, and a later edit after reading the file waits for Apply', async () => {
    vi.useFakeTimers();
    const { t, launch, get } = await withCaptains();
    capy();
    replies.push(call('findCaptainFiles', { captain: 'Juniper', type: 'pdf' }), call('saveCaptainFile', { file: 'f:cap_juniper/file_pdf', folder: 'Field notes', as: 'text' }), '{"reply": "Saved."}');
    const { reply } = await ask(t, 'save the pdf juniper sent me to my field notes folder');
    const saved = (await t.query(api.documents.list, {})).find((d) => d.title === 'Q3 field notes')!;
    expect(reply.cards[0]).toMatchObject({ state: 'applied', lines: [{ plus: true, inDocs: true, text: 'Q3 field notes', doc: saved._id }] });
    const body = (await get(saved._id))!;
    expect(JSON.parse(body.content).content[0]).toMatchObject({ type: 'fileAttachment', attrs: { name: 'Q3 field notes.pdf' } });
    expect(documentText(body.content)).toContain('Moss counts rose on plots 2 and 4.');
    replies.push(call('readCaptainFile', { file: 'f:cap_juniper/file_pdf' }), call('editDocument', { doc: launch, action: 'append', markdown: 'From the notes.' }));
    const next = await ask(t, 'read it and add a line to the launch plan', reply.chatId);
    expect(next.reply.cards[0]).toMatchObject({ state: 'proposed', kind: 'edit' });
    expect((await get(launch))!.revision).toBe(0);
  });

  it("never reads a chat that isn't one of your Captains", async () => {
    vi.useFakeTimers();
    const { t } = await withCaptains(), paths = capy();
    replies.push(call('readCaptainFile', { file: 'f:jam_someone_else/file_pdf' }), '{"reply": "Not yours."}');
    await ask(t, 'open that file');
    expect(JSON.stringify((await prompts()).at(-1))).toContain('isn’t in one of your Captains’ chats');
    expect(paths.filter((p) => p.includes('someone_else'))).toEqual([]);
  });
});

describe('restructuring a section when the chat asks before it writes', () => {
  const proposing = (tool: string, args: Record<string, unknown>) => JSON.stringify({ calls: [{ tool, args }], propose: true });
  const blocksOf = (content: string) => JSON.parse(content).content;
  const restructured = [...SEASON_PLAN_BLOCKS.slice(0, 11), ...PLAN_B_GOALS_BLOCKS, ...SEASON_PLAN_BLOCKS.slice(17)];

  it('proposes a rewrite by block numbers from the version it read, and Apply makes it', async () => {
    vi.useFakeTimers();
    const { t, get } = await setup();
    const plan = await t.mutation(api.documents.create, { title: 'Season plan', content: SEASON_PLAN });
    replies.push(call('getDocument', { doc: plan }), proposing('editDocument', { doc: plan, action: 'replaceBlocks', block: 11, through: 16, markdown: PLAN_B_GOALS }), '{"reply": "It\u2019s on the card."}');
    const { reply, messageId } = await ask(t, 'nest the points under each goal in plan b and make the guardrail a callout');
    expect(JSON.stringify((await prompts()).at(-1))).not.toContain('Error');
    expect(reply.cards).toHaveLength(1);
    expect(reply.cards[0]).toMatchObject({ kind: 'edit', state: 'proposed', lines: [{ doc: plan, text: 'Rewrote blocks 11 to 16' }] });
    expect(reply.cards[0]).not.toHaveProperty('bases');
    expect((await get(plan))!.revision).toBe(0);
    expect(await t.mutation(api.agent.applyCard, { messageId, cardId: reply.cards[0]!.id, skip: [] })).toEqual({ ok: true });
    expect(blocksOf((await get(plan))!.content)).toEqual(restructured);
    const stored = await t.run((ctx) => ctx.db.get(messageId as Id<'agentMessages'>));
    expect(stored!.cards[0]).toMatchObject({ state: 'applied' });
    expect(stored!.cards[0]).not.toHaveProperty('bases');
  });

  it('tells the model which paths an ambiguous heading has, proposes by the path, and Apply keeps what you changed meanwhile', async () => {
    vi.useFakeTimers();
    const { t, get } = await setup();
    const plan = await t.mutation(api.documents.create, { title: 'Season plan', content: SEASON_PLAN });
    replies.push(
      proposing('editDocument', { doc: plan, action: 'replaceSection', heading: 'Goals', markdown: PLAN_B_GOALS }),
      proposing('editDocument', { doc: plan, action: 'replaceSection', heading: 'Plan B / Goals', markdown: PLAN_B_GOALS }),
      '{"reply": "It\u2019s on the card."}',
    );
    const { reply, messageId } = await ask(t, 'restructure the goals in plan b');
    expect(JSON.stringify((await prompts()).at(-1))).toContain('\\"Goals\\" matches 2 headings: \\"Season plan / Goals\\" (block 6), \\"Season plan / Plan B / Goals\\" (block 11)');
    expect(reply.cards).toHaveLength(1);
    expect(reply.cards[0]).toMatchObject({ state: 'proposed', lines: [{ doc: plan, text: 'Rewrote the section \u201cGoals\u201d' }] });
    const typed = structuredClone(SEASON_PLAN_BLOCKS);
    typed[3] = { type: 'paragraph', content: [{ type: 'text', text: 'One trail film a day from the cutting room, reviewed by Odette and Bram.' }] };
    await t.mutation(api.documents.update, { id: plan, title: 'Season plan', content: JSON.stringify({ type: 'doc', content: typed }), revision: 0 });
    expect(await t.mutation(api.agent.applyCard, { messageId, cardId: reply.cards[0]!.id, skip: [] })).toEqual({ ok: true });
    expect(blocksOf((await get(plan))!.content)).toEqual([...typed.slice(0, 11), ...PLAN_B_GOALS_BLOCKS, ...typed.slice(17)]);
  });

  it('applies a block-numbered rewrite to the version it read when the document changed before Apply', async () => {
    vi.useFakeTimers();
    const { t, get } = await setup();
    const plan = await t.mutation(api.documents.create, { title: 'Season plan', content: SEASON_PLAN });
    replies.push(call('getDocument', { doc: plan }), proposing('editDocument', { doc: plan, action: 'replaceBlocks', block: 11, through: 16, markdown: PLAN_B_GOALS }), '{"reply": "On the card."}');
    const { reply, messageId } = await ask(t, 'restructure the goals in plan b');
    const typed = [{ type: 'paragraph', content: [{ type: 'text', text: 'Draft, not shared yet.' }] }, ...SEASON_PLAN_BLOCKS];
    await t.mutation(api.documents.update, { id: plan, title: 'Season plan', content: JSON.stringify({ type: 'doc', content: typed }), revision: 0 });
    expect(await t.mutation(api.agent.applyCard, { messageId, cardId: reply.cards[0]!.id, skip: [] })).toEqual({ ok: true });
    expect(blocksOf((await get(plan))!.content)).toEqual([typed[0], ...restructured]);
  });
});
