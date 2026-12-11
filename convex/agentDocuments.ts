// yoji Agent's Documents tools: list, search and read every document you own, and create, edit, rename, move and
// delete them when you ask. Reads run as internal queries from the agent's turn, which only your signed-in session can
// start (agent:send is a userMutation, the same check documents:list makes). Writes go through the helpers
// documents.ts's own mutations use, so a change is a new revision exactly like a save from an editor: every open
// editor on the Mac or phone merges it with any typing it hasn't saved yet (shared/documentMerge.ts), and a save
// still based on the older revision is refused and merged instead of overwriting it.
import { ConvexError, v, type Infer } from 'convex/values';
import { CallError, type AgentCall, type ChangeLine } from '../src/shared/agent';
import { applyEdit, contentFromMarkdown, EditError, readableDocument, usesBlockNumbers, type DocumentEdit } from '../src/shared/agentDocuments';
import { appendBlock, attachmentNode, documentText, parseDocument } from '../src/shared/documentContent';
import { mergeDocuments } from '../src/shared/documentMerge';
import type { Doc, Id } from './_generated/dataModel';
import { internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';
import { readBase } from './agentSchema';
import { deleteDocument, insertDocument, insertFolder, listDocuments, listFolders, moveDocument, saveDocument, searchText } from './documents';
import type { UndoEntry } from './lib';

/** Tools that read your Documents, and tools that change them (the last one saves a file a Captain sent, agentFiles.ts). */
export const DOC_READS = ['listDocuments', 'findDocuments', 'getDocument'] as const;
export const DOC_WRITES = ['createDocument', 'editDocument', 'renameDocument', 'moveDocument', 'createFolder', 'deleteDocument', 'saveCaptainFile'] as const;
export const isDocRead = (tool: string): boolean => (DOC_READS as readonly string[]).includes(tool);
export const isDocWrite = (tool: string): boolean => (DOC_WRITES as readonly string[]).includes(tool);

/** The version of a document the agent read this turn: editDocument's block numbers mean blocks of this one. */
export type ReadBase = Infer<typeof readBase>;

/** A file from a Captain's chat, already copied into storage by the action (agentFiles.ts), for saveCaptainFile. */
export interface StoredFile { url: string; name: string; mime: string; size: number; text?: string }

const LIST_MAX = 200, LIST_DEFAULT = 60, SEARCH_DEFAULT = 10;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const quote = (s: string) => '“' + s + '”';
const fieldsOf = ({ _id, _creationTime, ...fields }: Doc<'documents'>) => fields;
const plain = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

type Folder = { _id: Id<'folders'>; name: string; parentId?: Id<'folders'> };

/** Every folder's path ("Plans / Launch"), for lists and for naming a folder by its path. */
function paths(folders: Folder[]): Map<string, string> {
  const by = new Map(folders.map((f) => [f._id as string, f]));
  const out = new Map<string, string>();
  const path = (f: Folder, seen = 0): string => (f.parentId && by.has(f.parentId) && seen < 20 ? path(by.get(f.parentId)!, seen + 1) + ' / ' : '') + f.name;
  for (const f of folders) out.set(f._id, path(f));
  return out;
}

/** A document named by its id or its title (an exact title first, else the one title that holds those words). */
export async function findDocument(ctx: QueryCtx, ref: unknown): Promise<Doc<'documents'>> {
  const r = str(ref).replace(/^doc:\s*/i, '');
  if (!r) throw new CallError('doc is required: a document id from listDocuments or findDocuments, or its exact title');
  const id = ctx.db.normalizeId('documents', r), byId = id && (await ctx.db.get(id));
  if (byId) return byId;
  const all = await listDocuments(ctx), want = plain(r);
  const exact = all.filter((d) => plain(d.title) === want), loose = all.filter((d) => plain(d.title).includes(want));
  const found = exact.length ? exact : loose;
  if (found.length === 1) return (await ctx.db.get(found[0]!._id as Id<'documents'>))!;
  if (!found.length) throw new CallError('no document ' + quote(r) + '. Search with findDocuments, or list them with listDocuments');
  throw new CallError(quote(r) + ' matches ' + found.length + ' documents: ' + found.slice(0, 6).map((d) => quote(d.title) + ' [' + d._id + ']').join(', ') + '. Name one by its id');
}

/** A folder named by its id, its name or its path; null or "" is the top level. Folders made earlier in the same step count. */
async function findFolder(ctx: QueryCtx, ref: unknown, made: Folder[] = []): Promise<Id<'folders'> | undefined> {
  if (ref === null || ref === undefined || str(ref) === '' || /^(none|top|top level|root)$/i.test(str(ref))) return undefined;
  const r = str(ref).replace(/^folder:\s*/i, '');
  const id = ctx.db.normalizeId('folders', r), byId = id && (await ctx.db.get(id));
  if (byId) return byId._id;
  const stored: Folder[] = await listFolders(ctx), folders = [...stored, ...made.filter((m) => !stored.some((f) => f._id === m._id))], named = paths(folders), want = plain(r);
  const found = folders.filter((f) => plain(f.name) === want || plain(named.get(f._id) ?? '') === want.replace(/\s*\/\s*/g, ' / '));
  if (found.length === 1) return found[0]!._id;
  if (!found.length) throw new CallError('no folder ' + quote(r) + '. Folders: ' + ([...named.values()].map(quote).join(', ') || 'none') + '. createFolder makes one');
  throw new CallError(quote(r) + ' matches ' + found.length + ' folders: ' + found.map((f) => quote(named.get(f._id)!) + ' [' + f._id + ']').join(', '));
}

/** Task chips and sub-page links in a document, by id, as words for its Markdown. */
async function labelsFor(ctx: QueryCtx, content: string) {
  const tasks = new Map<string, string>(), pages = new Map<string, string>();
  const walk = async (node: { type?: string; attrs?: Record<string, unknown>; content?: unknown[] }): Promise<void> => {
    if (node.type === 'taskMention') {
      const id = ctx.db.normalizeId('tasks', String(node.attrs?.taskId)), t = id && (await ctx.db.get(id));
      if (t) tasks.set(t._id, 'YJ-' + t.num + ' ' + t.title);
    }
    if (node.type === 'pageLink') {
      const id = ctx.db.normalizeId('documents', String(node.attrs?.docId)), d = id && (await ctx.db.get(id));
      if (d) pages.set(d._id, d.title + ' [' + d._id + ']');
    }
    for (const kid of node.content ?? []) await walk(kid as never);
  };
  await walk(parseDocument(content) as never);
  return { task: (id: string) => tasks.get(id), page: (id: string) => pages.get(id) };
}


/** A CallError from a query, as a ConvexError, so its words reach the agent's action as they are. */
async function worded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof CallError) throw new ConvexError(e.message);
    throw e;
  }
}

const docLine = (d: { _id: string; title: string; folderId?: string; updatedAt: number; preview?: string; editedBy?: string; parentId?: string }, named: Map<string, string>, titles: Map<string, string>) =>
  '- ' + quote(d.title) + ' [' + d._id + ']' + (d.folderId && named.get(d.folderId) ? ' in ' + named.get(d.folderId) : '') + (d.parentId && titles.get(d.parentId) ? ', sub-page of ' + quote(titles.get(d.parentId)!) : '') + ', edited ' + day(d.updatedAt) + (d.editedBy === 'agent' ? ' by yoji Agent' : '') + (d.preview ? ': ' + d.preview.slice(0, 100) : '');

/** listDocuments: the folders, then the documents (in one folder when asked), newest edit first. */
export const list = internalQuery({
  args: { folder: v.optional(v.any()), limit: v.optional(v.any()) },
  handler: (ctx, { folder, limit }): Promise<{ text: string; count: number }> => worded(async () => {
    const [docs, folders] = await Promise.all([listDocuments(ctx), listFolders(ctx)]);
    const named = paths(folders), titles = new Map(docs.map((d) => [d._id as string, d.title]));
    const only = folder === undefined ? null : (await findFolder(ctx, folder)) ?? 'top';
    const shown = docs.filter((d) => only === null || (only === 'top' ? !d.folderId : d.folderId === only)).sort((a, b) => b.updatedAt - a.updatedAt);
    const most = Math.min(LIST_MAX, Math.max(1, Number(limit) || LIST_DEFAULT));
    const head = 'Folders: ' + (folders.length ? folders.map((f) => quote(named.get(f._id)!) + ' [' + f._id + ']').join(', ') : 'none');
    const body = shown.length ? shown.slice(0, most).map((d) => docLine(d, named, titles)).join('\n') : 'No documents' + (only === null ? '.' : ' there.');
    const more = shown.length > most ? '\n(' + (shown.length - most) + ' more; pass a larger limit or a folder.)' : '';
    return { text: head + '\nDocuments' + (only === null ? '' : only === 'top' ? ' at the top level' : ' in ' + named.get(only)) + ' (' + shown.length + '), newest edit first:\n' + body + more, count: shown.length };
  }),
});

/** findDocuments: titles that hold every word first, then documents whose text does, each with the words around its match. */
export const search = internalQuery({
  args: { text: v.optional(v.any()), limit: v.optional(v.any()) },
  handler: (ctx, { text, limit }): Promise<{ text: string; found: { id: string; title: string }[] }> => worded(async () => {
    const q = str(text);
    if (!q) throw new CallError('text is required: the words to look for');
    const most = Math.min(30, Math.max(1, Number(limit) || SEARCH_DEFAULT)), words = plain(q).split(' ');
    const [docs, folders, hits] = await Promise.all([listDocuments(ctx), listFolders(ctx), searchText(ctx, q, most)]);
    const named = paths(folders), titles = new Map(docs.map((d) => [d._id as string, d.title]));
    const byTitle = docs.filter((d) => words.every((w) => plain(d.title).includes(w)));
    const seen = new Set<string>(), lines: string[] = [], found: { id: string; title: string }[] = [];
    for (const d of byTitle) {
      if (found.length >= most) break;
      seen.add(d._id);
      found.push({ id: d._id, title: d.title });
      lines.push(docLine(d, named, titles) + ' (title matches)');
    }
    for (const h of hits) {
      if (found.length >= most || seen.has(h._id)) continue;
      seen.add(h._id);
      found.push({ id: h._id, title: h.title });
      lines.push(docLine({ ...h, preview: undefined }, named, titles) + '\n  …' + h.snippet + '…');
    }
    return { text: lines.length ? 'Documents matching ' + quote(q) + ':\n' + lines.join('\n') : 'No document matches ' + quote(q) + '.', found };
  }),
});

/** getDocument: the document as numbered Markdown blocks, and the version read, which editDocument's block numbers refer to. */
export const read = internalQuery({
  args: { doc: v.optional(v.any()) },
  handler: (ctx, { doc }): Promise<{ text: string; base: ReadBase }> => worded(async () => {
    const d = await findDocument(ctx, doc);
    const folders = await listFolders(ctx), named = paths(folders);
    const parent = d.parentId && (await ctx.db.get(d.parentId));
    const body = readableDocument(d.content, await labelsFor(ctx, d.content));
    const head = quote(d.title) + ' [' + d._id + ']' + (d.folderId && named.get(d.folderId) ? ' in ' + named.get(d.folderId) : ' at the top level') + (parent ? ', sub-page of ' + quote(parent.title) + ' [' + parent._id + ']' : '') + ', edited ' + day(d.updatedAt) + (d.editedBy === 'agent' ? ' by yoji Agent' : '') + ', ' + body.blocks + ' blocks.';
    return { text: head + '\nBlocks, each after its number (editDocument takes these numbers):\n' + body.text, base: { id: d._id, revision: d.revision, title: d.title, content: d.content } };
  }),
});

/** What one write tool did, for its change card and the model. */
export interface DocResult { lines: ChangeLine[]; undo: UndoEntry[]; touched: { id: string; title: string }[]; read: ReadBase[] }

export const asEdit = (a: Record<string, unknown>): DocumentEdit => ({ action: str(a.action) as DocumentEdit['action'], ...(a.heading !== undefined ? { heading: str(a.heading) } : {}), ...(a.block !== undefined && a.block !== null ? { block: Number(a.block) } : {}), ...(a.through !== undefined && a.through !== null ? { through: Number(a.through) } : {}), ...(typeof a.markdown === 'string' ? { markdown: a.markdown } : {}) });

/**
 * Checks Documents write calls and, unless \`dry\`, runs them in order: what a change card shows, its undo (newest
 * first) and the documents touched. \`dry\` only checks them and words the card, for a proposal (deletes always wait
 * for Apply). Throws a CallError naming the call that can't run; the mutation then changes nothing.
 */
export async function runDocCalls(ctx: MutationCtx, calls: AgentCall[], bases: ReadBase[] = [], dry = false, skip: string[] = []): Promise<DocResult> {
  const lines: ChangeLine[] = [], undo: UndoEntry[][] = [], touched: { id: string; title: string }[] = [], made: Folder[] = [], read: ReadBase[] = [];
  const touch = (id: string, title: string) => void (touched.some((x) => x.id === id) || touched.push({ id, title }));
  for (const [i, call] of calls.entries()) {
    const key = String(i), a = call.args ?? {};
    if (skip.includes(key)) continue;
    try {
      switch (call.tool) {
        case 'createDocument':
        case 'saveCaptainFile': {
          const file = call.tool === 'saveCaptainFile' ? (a._stored as StoredFile | undefined) : undefined;
          if (call.tool === 'saveCaptainFile' && !file) throw new CallError('that file wasn’t fetched; call saveCaptainFile again with the file from findCaptainFiles');
          const title = str(a.title) || (file ? file.name.replace(/\.[^.]+$/, '') : '');
          if (!title) throw new CallError('title is required');
          const parent = a.parent ? await findDocument(ctx, a.parent) : undefined;
          const folderId = a.folder !== undefined && a.folder !== null && str(a.folder) ? await findFolder(ctx, a.folder, made) : parent?.folderId;
          let content: string;
          try {
            content = file ? fileContent(file, str(a.as) === 'text') : contentFromMarkdown(typeof a.markdown === 'string' ? a.markdown : undefined);
          } catch (e) {
            throw new CallError(e instanceof Error ? e.message : 'that Markdown can’t be a document');
          }
          lines.push({ key, plus: true, inDocs: true, text: title });
          if (dry) break;
          const id = await insertDocument(ctx, { title, content, folderId, parentId: parent?._id, editedBy: 'agent' });
          lines[lines.length - 1] = { ...lines[lines.length - 1]!, doc: id };
          undo.push([{ table: 'documents', id, before: null }]);
          touch(id, title);
          if (parent) {
            const linked = JSON.stringify(appendBlock(parseDocument(parent.content), { type: 'pageLink', attrs: { docId: id, title: null } }));
            await saveDocument(ctx, parent, { title: parent.title, content: linked, editedBy: 'agent' });
            undo.push([{ table: 'documents', id: parent._id, before: fieldsOf(parent), after: { title: parent.title, content: linked } }]);
          }
          break;
        }
        case 'editDocument': {
          const d = await findDocument(ctx, a.doc), edit = asEdit(a), base = bases.find((b) => b.id === d._id);
          if (usesBlockNumbers(edit) && !base) throw new CallError('block numbers come from getDocument: read ' + quote(d.title) + ' first in this turn, or name a section by its heading');
          if (!read.some((r) => r.id === d._id)) read.push(base ?? { id: d._id, revision: d.revision, title: d.title, content: d.content });
          let content: string, line: string;
          try {
            const done = applyEdit(base ? base.content : d.content, edit);
            line = done.line;
            content = done.content;
          } catch (e) {
            if (e instanceof EditError) throw new CallError(e.message);
            throw e;
          }
          if (base && base.revision !== d.revision) {
            const merged = mergeDocuments({ title: base.title, content: base.content }, { title: base.title, content }, { title: d.title, content: d.content });
            if (!merged) throw new CallError(quote(d.title) + ' changed while you worked; read it again');
            content = merged.draft.content;
          }
          lines.push({ key, doc: d._id, label: d.title, text: line });
          if (dry || content === d.content) break;
          await saveDocument(ctx, d, { title: d.title, content, editedBy: 'agent' });
          undo.push([{ table: 'documents', id: d._id, before: fieldsOf(d), after: { title: d.title, content } }]);
          touch(d._id, d.title);
          break;
        }
        case 'renameDocument': {
          const d = await findDocument(ctx, a.doc), title = str(a.title);
          if (!title) throw new CallError('title is required: the new title');
          if (title.length > 200) throw new CallError('keep the title under 200 characters');
          lines.push({ key, doc: d._id, label: d.title, text: 'Title', from: d.title, to: title });
          if (dry || title === d.title) break;
          await saveDocument(ctx, d, { title, content: d.content, editedBy: 'agent' });
          undo.push([{ table: 'documents', id: d._id, before: fieldsOf(d), after: { title, content: d.content } }]);
          touch(d._id, title);
          break;
        }
        case 'moveDocument': {
          const d = await findDocument(ctx, a.doc);
          if (!('folder' in a)) throw new CallError('folder is required: a folder name, or null for the top level');
          const folderId = await findFolder(ctx, a.folder, made), stored: Folder[] = await listFolders(ctx), folders = paths([...stored, ...made.filter((m) => !stored.some((f) => f._id === m._id))]);
          lines.push({ key, doc: d._id, label: d.title, text: 'Folder', from: d.folderId ? folders.get(d.folderId) ?? 'a folder' : 'Top level', to: folderId ? folders.get(folderId) ?? str(a.folder) : 'Top level' });
          if (dry || folderId === d.folderId) break;
          await moveDocument(ctx, d, folderId);
          undo.push([{ table: 'documents', id: d._id, before: fieldsOf(d) }]);
          touch(d._id, d.title);
          break;
        }
        case 'createFolder': {
          const name = str(a.name);
          if (!name) throw new CallError('name is required');
          const parent = a.parent !== undefined && a.parent !== null && str(a.parent) ? await findFolder(ctx, a.parent, made) : undefined;
          lines.push({ key, plus: true, inDocs: true, text: 'Folder ' + name });
          const id = dry ? ('new:' + name) as Id<'folders'> : await insertFolder(ctx, name, parent);
          made.push({ _id: id, name, ...(parent ? { parentId: parent } : {}) });
          if (!dry) undo.push([{ table: 'folders', id, before: null }]);
          break;
        }
        case 'deleteDocument': {
          const d = await findDocument(ctx, a.doc);
          lines.push({ key, doc: d._id, label: d.title, text: d.title });
          if (dry) break;
          const children = await deleteDocument(ctx, d);
          undo.push([{ table: 'documents', id: d._id, before: fieldsOf(d) }, ...children.map((c): UndoEntry => ({ table: 'documents', id: c._id, before: fieldsOf(c) }))]);
          touch(d._id, d.title);
          break;
        }
        default:
          throw new CallError('unknown Documents tool ' + call.tool);
      }
    } catch (e) {
      if (e instanceof CallError) throw new CallError(call.tool + ' (call ' + (i + 1) + '): ' + e.message);
      throw e;
    }
  }
  return { lines, undo: undo.reverse().flat(), touched, read };
}

/** A saved Captain file as a document: the file itself first, then its text when asked to import it as text. */
function fileContent(file: StoredFile, asText: boolean): string {
  const blocks: Record<string, unknown>[] = [attachmentNode(file.url, { name: file.name, mime: file.mime, size: file.size })];
  const text = asText ? (file.text ?? '').trim() : '';
  if (text) for (const para of text.split(/\n{2,}/).map((p) => p.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean)) blocks.push({ type: 'paragraph', content: [{ type: 'text', text: para }] });
  let content = JSON.stringify({ type: 'doc', content: blocks });
  while (content.length > 240_000 && blocks.length > 1) {
    blocks.splice(Math.max(1, blocks.length - 20));
    content = JSON.stringify({ type: 'doc', content: blocks });
  }
  parseDocument(content);
  return content;
}

/** How long a document is in words, for the model's result line. */
export const wordCount = (content: string): number => documentText(content).split(' ').filter(Boolean).length;
