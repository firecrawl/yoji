import type { WithoutSystemFields } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { documentHead, documentPreview, HEAD_KINDS, documentSnippet, documentText, documentTitle, EMPTY_DOCUMENT, parseDocument, type DocumentMatch } from '../src/shared/documentContent';
import { arranged } from '../src/shared/folders';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';
import { userMutation, userQuery } from './lib';

export const documentFields = {
  title: v.string(),
  content: v.string(),
  revision: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
  folderId: v.optional(v.id('folders')),
  /** Place in its folder, lowest first: dragging numbers a folder's documents from 0, while making or moving one in gives it minus the time, so it lands on top. */
  rank: v.optional(v.number()),
  /** The start of its text for the list, kept at each save (documentPreview); documents saved before it existed get it worked out in list. */
  preview: v.optional(v.string()),
  /** Its first blocks for its card, kept at each save (documentHead) and by backfill. Left out of list and search, so their size stays as it was. */
  head: v.optional(v.array(v.object({ kind: v.union(...HEAD_KINDS.map((kind) => v.literal(kind))), text: v.optional(v.string()), level: v.optional(v.number()), checked: v.optional(v.boolean()), src: v.optional(v.string()), docId: v.optional(v.string()) }))),
  /** The document it's a sub-page of; when that one is deleted, its sub-pages move up to its parent. */
  parentId: v.optional(v.id('documents')),
  /** Who saved this revision when it wasn't you in an editor: yoji Agent, at your request. Your next save in an editor clears it. */
  editedBy: v.optional(v.literal('agent')),
};

/** What list shows of a document, kept in step at every write so list reads no document text (summarize). */
export const documentSummaryFields = {
  document: v.id('documents'),
  title: v.string(),
  revision: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
  folderId: v.optional(v.id('folders')),
  rank: v.optional(v.number()),
  preview: v.string(),
  parentId: v.optional(v.id('documents')),
  editedBy: v.optional(v.literal('agent')),
};

export const folderFields = {
  name: v.string(),
  parentId: v.optional(v.id('folders')),
  createdAt: v.number(),
  rank: v.optional(v.number()),
};

const MAX_FOLDER_NAME = 120;
const folderName = (name: string) => name.trim().replace(/\s+/g, ' ').slice(0, MAX_FOLDER_NAME) || 'Untitled folder';

function validate(title: string, content: string) {
  try {
    parseDocument(content);
    return documentTitle(title);
  } catch (error) {
    throw new ConvexError(error instanceof Error ? error.message : 'Invalid document');
  }
}

/** The counters row backfill leaves once every document has its summary; until then list reads the documents themselves. */
const SUMMARIZED = 'documentSummaries';
const summarized = async (ctx: QueryCtx) => !!(await ctx.db.query('counters').withIndex('by_name', (q) => q.eq('name', SUMMARIZED)).unique());

/** A deployment with no documents has nothing to backfill, so its list reads summaries from the start (data:init calls this). */
export async function summarizeEmpty(ctx: MutationCtx): Promise<void> {
  if (!(await summarized(ctx)) && !(await ctx.db.query('documents').first())) await ctx.db.insert('counters', { name: SUMMARIZED, value: 1 });
}

type DocumentFields = Omit<Doc<'documents'>, '_creationTime'> & { _creationTime?: number };

/** Writes a document's summary row, unless it already says the same. */
async function summarize(ctx: MutationCtx, { _id, _creationTime, content, head: _head, ...fields }: DocumentFields): Promise<boolean> {
  const summary: WithoutSystemFields<Doc<'documentSummaries'>> = { document: _id, ...fields, preview: fields.preview ?? documentPreview(content) };
  const row = await ctx.db.query('documentSummaries').withIndex('by_document', (q) => q.eq('document', _id)).unique();
  if (row && (Object.keys(documentSummaryFields) as (keyof typeof summary)[]).every((key) => row[key] === summary[key])) return false;
  if (row) await ctx.db.replace(row._id, summary);
  else await ctx.db.insert('documentSummaries', summary);
  return true;
}

/** Every document without its text, in list order: what documents:list answers, and what yoji Agent lists. */
export async function listDocuments(ctx: QueryCtx) {
  if (await summarized(ctx)) return arranged((await ctx.db.query('documentSummaries').withIndex('by_updated').order('desc').collect()).map(({ _id: _row, _creationTime, document, ...summary }) => ({ _id: document, ...summary })), (d) => d.updatedAt);
  return arranged((await ctx.db.query('documents').withIndex('by_updated').order('desc').collect()).map(({ _creationTime, content, head: _head, ...document }) => ({ ...document, preview: document.preview ?? documentPreview(content) })), (d) => d.updatedAt);
}

export const list = userQuery({
  args: {},
  handler: (ctx) => listDocuments(ctx),
});

const SEARCH_WORDS = 8, SEARCH_HITS = 20;
/**
 * Documents whose text has every word of `query`, best match first, each with the words around its first match.
 * The search index covers the stored JSON, so hits are checked against the document's words (a search for
 * "paragraph" mustn't match every document).
 */
export const search = userQuery({
  args: { query: v.string() },
  handler: (ctx, { query }) => searchText(ctx, query),
});

/** What documents:search answers, and what yoji Agent searches. */
export async function searchText(ctx: QueryCtx, query: string, most = SEARCH_HITS): Promise<DocumentMatch[]> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, SEARCH_WORDS);
  if (!words.length) return [];
  const hits = await ctx.db.query('documents').withSearchIndex('search_content', (q) => q.search('content', words.join(' '))).take(SEARCH_HITS * 2);
  const found: DocumentMatch[] = [];
  for (const { content, head: _head, ...document } of hits) {
    const text = documentText(content), lower = text.toLowerCase();
    if (!words.every((word) => lower.includes(word))) continue;
    found.push({ ...document, preview: document.preview ?? documentPreview(content), snippet: documentSnippet(text, words) });
    if (found.length === most) break;
  }
  return found;
}

const HEADS = 100;
/** The first blocks of these documents for their cards, with the revision they were worked out at; missing ids are left out. */
export const heads = userQuery({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, { ids }) => {
    const found = [];
    for (const id of ids.slice(0, HEADS)) {
      const did = ctx.db.normalizeId('documents', id), document = did && await ctx.db.get(did);
      if (document) found.push({ _id: document._id, revision: document.revision, head: document.head ?? documentHead(document.content) });
    }
    return found;
  },
});

export const get = userQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const did = ctx.db.normalizeId('documents', id);
    return did ? ctx.db.get(did) : null;
  },
});

/** Makes a document; with `parentId` it's a sub-page of that one, and sits in its folder unless given another. */
export const create = userMutation({
  args: { title: v.optional(v.string()), content: v.optional(v.string()), folderId: v.optional(v.string()), parentId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const parent = args.parentId ? await existingDocument(ctx, args.parentId) : undefined;
    const folderId = args.folderId ? await existingFolder(ctx, args.folderId) : parent?.folderId;
    return insertDocument(ctx, { title: args.title ?? '', content: args.content ?? EMPTY_DOCUMENT, folderId, parentId: parent?._id });
  },
});

/** Makes a document from checked parts, the way documents:create does; yoji Agent's createDocument comes through here too. */
export async function insertDocument(ctx: MutationCtx, args: { title: string; content: string; folderId?: Id<'folders'>; parentId?: Id<'documents'>; editedBy?: 'agent' }): Promise<Id<'documents'>> {
  const title = validate(args.title, args.content), now = Date.now(), { content } = args;
  const document = { title, content, revision: 0, createdAt: now, updatedAt: now, rank: -now, preview: documentPreview(content), head: documentHead(content), ...(args.folderId ? { folderId: args.folderId } : {}), ...(args.parentId ? { parentId: args.parentId } : {}), ...(args.editedBy ? { editedBy: args.editedBy } : {}) };
  const id = await ctx.db.insert('documents', document);
  await summarize(ctx, { _id: id, ...document });
  return id;
}

/** Moves a document into a folder, or to the top level with no folder. Its revision and edit time stay as they are. */
export const move = userMutation({
  args: { id: v.string(), folderId: v.union(v.string(), v.null()) },
  handler: async (ctx, { id, folderId }) => {
    const did = ctx.db.normalizeId('documents', id), current = did && await ctx.db.get(did);
    if (!current) throw new ConvexError('This document no longer exists');
    await moveDocument(ctx, current, folderId ? await existingFolder(ctx, folderId) : undefined);
    return null;
  },
});

/** Puts a document in a folder (undefined: the top level) on top of it, as documents:move does. */
export async function moveDocument(ctx: MutationCtx, current: Doc<'documents'>, folderId: Id<'folders'> | undefined): Promise<void> {
  const patch = { folderId, rank: -Date.now() };
  await ctx.db.patch(current._id, patch);
  await summarize(ctx, { ...current, ...patch });
}

export const listFolders = async (ctx: QueryCtx) => arranged((await ctx.db.query('folders').collect()).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })), (f) => f.createdAt);

export const folders = userQuery({
  args: {},
  handler: (ctx) => listFolders(ctx),
});

export const createFolder = userMutation({
  args: { name: v.string(), parentId: v.optional(v.string()) },
  handler: async (ctx, { name, parentId }) => insertFolder(ctx, name, parentId ? await existingFolder(ctx, parentId) : undefined),
});

/** Makes a folder, as documents:createFolder does; yoji Agent's createFolder comes through here too. */
export async function insertFolder(ctx: MutationCtx, name: string, parent: Id<'folders'> | undefined): Promise<Id<'folders'>> {
  const now = Date.now();
  return ctx.db.insert('folders', { name: folderName(name), createdAt: now, rank: -now, ...(parent ? { parentId: parent } : {}) });
}

export const renameFolder = userMutation({
  args: { id: v.string(), name: v.string() },
  handler: async (ctx, { id, name }) => {
    await ctx.db.patch(await existingFolder(ctx, id), { name: folderName(name) });
    return null;
  },
});

/** Nests a folder inside another, or moves it to the top level; a folder can't go inside itself or its own subfolders. */
export const moveFolder = userMutation({
  args: { id: v.string(), parentId: v.union(v.string(), v.null()) },
  handler: async (ctx, { id, parentId }) => {
    const folder = await existingFolder(ctx, id);
    const parent = parentId ? await existingFolder(ctx, parentId) : undefined;
    await nest(ctx, folder, parent);
    await ctx.db.patch(folder, { parentId: parent, rank: -Date.now() });
    return null;
  },
});

async function nest(ctx: MutationCtx, folder: Id<'folders'>, parent: Id<'folders'> | undefined): Promise<void> {
  for (let at = parent; at; at = (await ctx.db.get(at))?.parentId) if (at === folder) throw new ConvexError('A folder can’t go inside itself');
}

/**
 * Drag and drop: puts a document or folder in \`parent\` (null for the top level) and numbers \`order\`, that
 * level's documents or folders top to bottom with the dragged one in its new place. Ids that are gone or
 * belong elsewhere are skipped, so a list that changed underneath can't scramble another folder.
 */
export const arrange = userMutation({
  args: { kind: v.union(v.literal('document'), v.literal('folder')), id: v.string(), parent: v.union(v.string(), v.null()), order: v.array(v.string()) },
  handler: async (ctx, { kind, id, parent, order }) => {
    const target = parent ? await existingFolder(ctx, parent) : undefined;
    if (kind === 'folder') {
      const folder = await existingFolder(ctx, id);
      await nest(ctx, folder, target);
      await ctx.db.patch(folder, { parentId: target });
      for (const [rank, other] of order.entries()) {
        const fid = ctx.db.normalizeId('folders', other), row = fid && await ctx.db.get(fid);
        if (row && row.parentId === target) await ctx.db.patch(row._id, { rank });
      }
      return null;
    }
    const did = ctx.db.normalizeId('documents', id), current = did && await ctx.db.get(did);
    if (!current) throw new ConvexError('This document no longer exists');
    await ctx.db.patch(current._id, { folderId: target });
    await summarize(ctx, { ...current, folderId: target });
    for (const [rank, other] of order.entries()) {
      const oid = ctx.db.normalizeId('documents', other), row = oid && await ctx.db.get(oid);
      if (!row || row.folderId !== target) continue;
      await ctx.db.patch(row._id, { rank });
      await summarize(ctx, { ...row, rank });
    }
    return null;
  },
});

/** Deletes a folder without deleting anything in it: its documents and subfolders move up to its parent. */
export const removeFolder = userMutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const fid = ctx.db.normalizeId('folders', id), folder = fid && await ctx.db.get(fid);
    if (folder) await dropFolder(ctx, folder);
    return null;
  },
});

/** Deletes a folder and moves what it held up to its parent, as documents:removeFolder does. */
export async function dropFolder(ctx: MutationCtx, folder: Doc<'folders'>): Promise<void> {
  for (const child of await ctx.db.query('folders').withIndex('by_parent', (q) => q.eq('parentId', folder._id)).collect()) await ctx.db.patch(child._id, { parentId: folder.parentId });
  for (const document of await ctx.db.query('documents').withIndex('by_folder', (q) => q.eq('folderId', folder._id)).collect()) {
    await ctx.db.patch(document._id, { folderId: folder.parentId });
    await summarize(ctx, { ...document, folderId: folder.parentId });
  }
  await ctx.db.delete(folder._id);
}

export async function existingDocument(ctx: MutationCtx, id: string) {
  const did = ctx.db.normalizeId('documents', id), document = did && await ctx.db.get(did);
  if (!document) throw new ConvexError('This document no longer exists');
  return document;
}

export async function existingFolder(ctx: MutationCtx, id: string): Promise<Id<'folders'>> {
  const fid = ctx.db.normalizeId('folders', id), folder = fid && await ctx.db.get(fid);
  if (!folder) throw new ConvexError('This folder no longer exists');
  return folder._id;
}

/** Whether two versions differ only by empty lines at the end, as an editor adds when you click below the last block. */
function sameText(a: string, b: string): boolean {
  const blocks = (content: string) => {
    const all = parseDocument(content).content as { type: string; content?: unknown[] }[];
    let end = all.length;
    while (end > 0 && all[end - 1]!.type === 'paragraph' && !all[end - 1]!.content?.length) end--;
    return JSON.stringify(all.slice(0, end));
  };
  try { return blocks(a) === blocks(b); } catch { return false; }
}

export const update = userMutation({
  args: { id: v.string(), title: v.string(), content: v.string(), revision: v.number() },
  handler: async (ctx, args) => {
    const did = ctx.db.normalizeId('documents', args.id), current = did && await ctx.db.get(did);
    if (!current) throw new ConvexError('This document no longer exists');
    if (current.revision !== args.revision) throw new ConvexError('This document changed in another window. Save a copy or reload the latest version.');
    const agents = current.editedBy === 'agent' && args.title === current.title && sameText(args.content, current.content);
    return saveDocument(ctx, current, { title: args.title, content: args.content, ...(agents ? { editedBy: 'agent' as const } : {}) });
  },
});

/**
 * Saves a new revision of a document, as an editor's save does: the revision goes up by one, so every open editor takes
 * it as a newer version (merging it with any unsaved typing) and a save still based on the old revision is refused.
 * yoji Agent's edits come through here with editedBy 'agent'; your own saves clear it, unless all they add is empty lines at the end.
 */
export async function saveDocument(ctx: MutationCtx, current: Doc<'documents'>, next: { title: string; content: string; editedBy?: 'agent' }): Promise<{ revision: number; updatedAt: number }> {
  const title = validate(next.title, next.content);
  const revision = current.revision + 1, updatedAt = Math.max(Date.now(), current.updatedAt + 1);
  const patch = { title, content: next.content, revision, updatedAt, preview: documentPreview(next.content), head: documentHead(next.content), editedBy: next.editedBy };
  await ctx.db.patch(current._id, patch);
  await summarize(ctx, { ...current, ...patch });
  return { revision, updatedAt };
}

export const remove = userMutation({
  args: { id: v.string(), revision: v.number() },
  handler: async (ctx, { id, revision }) => {
    const did = ctx.db.normalizeId('documents', id), current = did && await ctx.db.get(did);
    if (!current) return null;
    if (current.revision !== revision) throw new ConvexError('This document changed in another window. Reload before deleting it.');
    await deleteDocument(ctx, current);
    return null;
  },
});

/** Deletes a document and its summary; its sub-pages move up to its parent. Answers the sub-pages as they were. */
export async function deleteDocument(ctx: MutationCtx, current: Doc<'documents'>): Promise<Doc<'documents'>[]> {
  const children = await ctx.db.query('documents').withIndex('by_parent', (q) => q.eq('parentId', current._id)).collect();
  for (const child of children) {
    await ctx.db.patch(child._id, { parentId: current.parentId });
    await summarize(ctx, { ...child, parentId: current.parentId });
  }
  await ctx.db.delete(current._id);
  const summary = await ctx.db.query('documentSummaries').withIndex('by_document', (q) => q.eq('document', current._id)).unique();
  if (summary) await ctx.db.delete(summary._id);
  return children;
}

/** Writes a document's fields back as they were (yoji Agent's Undo), keeping its summary in step. */
export async function putDocument(ctx: MutationCtx, id: Id<'documents'>, fields: Omit<Doc<'documents'>, '_id' | '_creationTime'>): Promise<void> {
  await ctx.db.replace(id, fields);
  await summarize(ctx, { _id: id, ...fields });
}

/** Brings back a deleted document under a new id (yoji Agent's Undo of a delete). */
export async function restoreDocument(ctx: MutationCtx, fields: Omit<Doc<'documents'>, '_id' | '_creationTime'>): Promise<Id<'documents'>> {
  const id = await ctx.db.insert('documents', fields);
  await summarize(ctx, { _id: id, ...fields });
  return id;
}

const BACKFILL_PAGE = 25;
/**
 * Works out every document's `head` again, and `preview` where it's missing, and writes its summary for list, a page at
 * a time, each page scheduling the next: `npx convex run documents:backfill`. Run it once after deploying, and again if
 * documentHead changes. Only those fields change, and only when they differ, so revisions and edit times stay put. The
 * last page marks the summaries complete, and from then on list reads them instead of every document.
 */
export const backfill = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db.query('documents').paginate({ cursor: cursor ?? null, numItems: BACKFILL_PAGE });
    let kept = 0;
    for (const document of page) {
      const head = documentHead(document.content);
      if (JSON.stringify(head) === JSON.stringify(document.head) && document.preview !== undefined) {
        if (await summarize(ctx, document)) kept++;
        continue;
      }
      const patch = { head, preview: document.preview ?? documentPreview(document.content) };
      await ctx.db.patch(document._id, patch);
      await summarize(ctx, { ...document, ...patch });
      kept++;
    }
    if (!isDone) await ctx.scheduler.runAfter(0, internal.documents.backfill, { cursor: continueCursor });
    else if (!(await summarized(ctx))) await ctx.db.insert('counters', { name: SUMMARIZED, value: 1 });
    return kept;
  },
});
