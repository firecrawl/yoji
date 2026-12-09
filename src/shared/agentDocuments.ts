// yoji Agent's view of your Documents: a document as numbered Markdown blocks for the model to read, and the edits it
// may make (append, insert, replace or remove a section by its heading or blocks by number) as pure functions on the
// stored block JSON. convex/agentDocuments.ts runs them inside one mutation and saves through the same path an
// editor's save takes, so every open editor merges the new revision with whatever you are still typing.
import { markdownBlocks, type DocNode } from './documentMarkdown';
import { EMPTY_DOCUMENT, MAX_DOCUMENT_LENGTH, parseDocument } from './documentContent';

export const EDIT_ACTIONS = ['append', 'prepend', 'insertAfter', 'insertBefore', 'replaceSection', 'replaceBlocks', 'removeSection', 'removeBlocks'] as const;
export type EditAction = (typeof EDIT_ACTIONS)[number];
export interface DocumentEdit { action: EditAction; heading?: string; block?: number; through?: number; markdown?: string }

/** The most of one document the model reads in a call; longer ones say where they were cut. */
export const READ_CHARS = 24_000;

/** A problem with a call, worded for the model. */
export class EditError extends Error {}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const textOf = (node: DocNode): string => node.text ?? (node.content ?? []).map(textOf).join('');
const isBlank = (node: DocNode) => node.type === 'paragraph' && !node.content?.length;
const blocksOf = (content: string): DocNode[] => parseDocument(content).content as DocNode[];
const blocksWord = (n: number) => n + ' block' + (n === 1 ? '' : 's');

/** Names for what Markdown can't spell: a task chip by its task, a sub-page by its title. */
export interface Labels { task?: (id: string) => string | undefined; page?: (id: string) => string | undefined }

/** Inline content as Markdown: marks as ** _ ~~ ` and links, task chips by their task. */
function inline(nodes: DocNode[] = [], labels: Labels): string {
  return nodes.map((n) => {
    if (n.type === 'hardBreak') return '  \n';
    if (n.type === 'taskMention') return '@' + (labels.task?.(String(n.attrs?.taskId)) ?? 'task');
    let s = n.text ?? '';
    for (const m of n.marks ?? []) {
      if (m.type === 'code') s = '`' + s + '`';
      else if (m.type === 'bold') s = '**' + s + '**';
      else if (m.type === 'italic') s = '_' + s + '_';
      else if (m.type === 'strike') s = '~~' + s + '~~';
      else if (m.type === 'link' && typeof m.attrs?.href === 'string') s = '[' + s + '](' + m.attrs.href + ')';
    }
    return s;
  }).join('');
}

/** One block as Markdown, as the model reads it (not meant to read back exactly). */
function blockMarkdown(node: DocNode, labels: Labels, indent = ''): string {
  const kids = node.content ?? [], a = node.attrs ?? {};
  switch (node.type) {
    case 'paragraph': return indent + inline(kids, labels);
    case 'heading': return indent + '#'.repeat(Number(a.level) || 1) + ' ' + inline(kids, labels);
    case 'codeBlock': return indent + '```' + (typeof a.language === 'string' ? a.language : '') + '\n' + textOf(node) + '\n```';
    case 'blockquote': return kids.map((k) => blockMarkdown(k, labels)).join('\n').split('\n').map((l) => indent + '> ' + l).join('\n');
    case 'horizontalRule': return indent + '---';
    case 'image': return indent + '![' + String(a.alt ?? '') + '](' + String(a.src ?? '') + ')';
    case 'fileAttachment': return indent + '[file: ' + String(a.name ?? 'File') + '](' + String(a.src ?? '') + ')';
    case 'pageLink': return indent + '[sub-page: ' + (labels.page?.(String(a.docId)) ?? String(a.title ?? 'Untitled')) + ']';
    case 'bulletList': case 'orderedList': case 'taskList': {
      const start = Number(a.start) || 1;
      return kids.map((item, i) => {
        const mark = node.type === 'orderedList' ? (start + i) + '. ' : node.type === 'taskList' ? (item.attrs?.checked ? '- [x] ' : '- [ ] ') : '- ';
        const [first, ...rest] = item.content ?? [];
        return [indent + mark + (first ? inline(first.content, labels) : ''), ...rest.map((r) => blockMarkdown(r, labels, indent + '  '))].join('\n');
      }).join('\n');
    }
    case 'table': return kids.map((row, r) => {
      const line = indent + '| ' + (row.content ?? []).map((cell) => (cell.content ?? []).map((c) => inline(c.content, labels)).join(' ')).join(' | ') + ' |';
      return r === 0 ? line + '\n' + indent + '|' + ' --- |'.repeat((row.content ?? []).length) : line;
    }).join('\n');
    default: return indent + inline(kids, labels);
  }
}

/**
 * A document as the model reads it: each top-level block as Markdown on its own, after its number in brackets
 * ("[3] ## Risks"). editDocument takes those numbers. Cut at READ_CHARS, saying which blocks are left out.
 */
export function readableDocument(content: string, labels: Labels = {}): { text: string; blocks: number } {
  const all = blocksOf(content);
  let text = '';
  for (const [i, node] of all.entries()) {
    const md = isBlank(node) ? '(empty line)' : blockMarkdown(node, labels) || '(' + node.type + ')';
    const line = '[' + i + '] ' + md;
    if (text.length + line.length > READ_CHARS) {
      text += '\n\n(Cut short: blocks ' + i + ' to ' + (all.length - 1) + ' not shown.)';
      break;
    }
    text += (text ? '\n\n' : '') + line;
  }
  return { text, blocks: all.length };
}

type Heading = { i: number; level: number; name: string };
const named = (hs: Heading[], name: string): Heading[] => {
  const want = words(name), exact = hs.filter((h) => h.name === want);
  return exact.length ? exact : hs.filter((h) => h.name.includes(want));
};

/**
 * The blocks a heading's section covers: the heading and everything up to the next heading of the same or a higher
 * level. A name matches a heading's words exactly, else the one heading that contains them. A heading whose name
 * repeats is named by the sections it sits in, outermost first: "Plan B / Goals".
 */
export function sectionOf(blocks: DocNode[], heading: string): { from: number; to: number } {
  const name = heading.replace(/^#+\s*/, '');
  if (!words(name)) throw new EditError('heading is empty');
  const all: Heading[] = blocks.flatMap((node, i) => (node.type === 'heading' ? [{ i, level: Number(node.attrs?.level) || 1, name: words(textOf(node)) }] : []));
  const end = (h: Heading) => (all.find((x) => x.i > h.i && x.level <= h.level)?.i ?? blocks.length) - 1;
  const parent = (h: Heading) => all.filter((x) => x.i < h.i && x.level < h.level && end(x) >= h.i).pop();
  const path = (h: Heading): string => { const p = parent(h); return (p ? path(p) + ' / ' : '') + textOf(blocks[h.i]!); };
  let found = named(all, name);
  const parts = name.split(/\s+[/>\u203a]\s+/).filter((p) => words(p));
  if (!found.length && parts.length > 1) {
    let within = all;
    for (const [n, part] of parts.entries()) {
      found = named(within, part);
      if (found.length !== 1 || n === parts.length - 1) break;
      const h = found[0]!;
      within = all.filter((x) => x.i > h.i && x.i <= end(h));
    }
  }
  if (!found.length) throw new EditError('no heading "' + heading + '". Headings: ' + (all.map((h) => '"' + textOf(blocks[h.i]!) + '"').join(', ') || 'none'));
  if (found.length > 1) throw new EditError('"' + heading + '" matches ' + found.length + ' headings: ' + found.map((h) => '"' + path(h) + '" (block ' + h.i + ')').join(', ') + '. Name one by its path as shown, or use its block numbers');
  const h = found[0]!;
  return { from: h.i, to: end(h) };
}

function range(blocks: DocNode[], e: DocumentEdit): { from: number; to: number } {
  if (typeof e.heading === 'string' && e.heading.trim()) return sectionOf(blocks, e.heading);
  const from = Number(e.block), to = e.through === undefined || e.through === null ? from : Number(e.through);
  if (e.block === undefined || e.block === null || !Number.isInteger(from) || from < 0 || from >= blocks.length) throw new EditError('give heading, or block as a block number from 0 to ' + (blocks.length - 1) + ' (getDocument shows them)');
  if (!Number.isInteger(to) || to < from || to >= blocks.length) throw new EditError('through must be a block number from ' + from + ' to ' + (blocks.length - 1));
  return { from, to };
}

/** Markdown as blocks the editor holds. */
export function markdownToBlocks(markdown: string): DocNode[] {
  const made = markdownBlocks(markdown.replace(/^\n+|\n+$/g, ''));
  try {
    parseDocument(JSON.stringify({ type: 'doc', content: made.length ? made : [{ type: 'paragraph' }] }));
  } catch {
    throw new EditError('that Markdown makes blocks a document can\u2019t hold');
  }
  return made;
}

/** Whether an edit names blocks by number, which only mean something against the version the agent read. */
export const usesBlockNumbers = (e: DocumentEdit): boolean => !(typeof e.heading === 'string' && e.heading.trim()) && e.action !== 'append' && e.action !== 'prepend';

/**
 * One edit applied to a document's content. Answers the new content and a line for the change card. Sections are
 * named by heading text; blocks by the numbers getDocument shows. Throws an EditError worded for the model.
 */
export function applyEdit(content: string, e: DocumentEdit): { content: string; line: string } {
  if (!EDIT_ACTIONS.includes(e.action)) throw new EditError('action is one of ' + EDIT_ACTIONS.join(', '));
  const doc = parseDocument(content), blocks = doc.content as DocNode[];
  const removing = e.action === 'removeSection' || e.action === 'removeBlocks';
  const md = typeof e.markdown === 'string' ? e.markdown : '';
  if (!removing && !md.trim()) throw new EditError('markdown is required: the text to put in');
  const added = removing ? [] : markdownToBlocks(md);
  const lone = blocks.length === 1 && isBlank(blocks[0]!);
  let next: DocNode[], line: string;
  switch (e.action) {
    case 'append': {
      let end = blocks.length;
      while (end > 0 && isBlank(blocks[end - 1]!)) end--;
      next = [...blocks.slice(0, end), ...added, ...(lone ? [] : blocks.slice(end))];
      line = 'Added ' + blocksWord(added.length) + ' at the end';
      break;
    }
    case 'prepend':
      next = [...added, ...(lone ? [] : blocks)];
      line = 'Added ' + blocksWord(added.length) + ' at the top';
      break;
    case 'insertAfter':
    case 'insertBefore': {
      const r = range(blocks, e), after = e.action === 'insertAfter', at = after ? r.to + 1 : r.from;
      next = [...blocks.slice(0, at), ...added, ...blocks.slice(at)];
      line = typeof e.heading === 'string' && e.heading.trim()
        ? 'Added ' + blocksWord(added.length) + (after ? ' at the end of \u201c' : ' above \u201c') + textOf(blocks[r.from]!) + '\u201d'
        : 'Added ' + blocksWord(added.length) + (after ? ' after block ' + r.to : ' before block ' + r.from);
      break;
    }
    case 'replaceSection':
    case 'removeSection': {
      if (typeof e.heading !== 'string' || !e.heading.trim()) throw new EditError('heading is required: the section\u2019s heading text');
      const r = sectionOf(blocks, e.heading), head = blocks[r.from]!;
      const body = added.length && added[0]!.type === 'heading' ? added : [head, ...added];
      next = [...blocks.slice(0, r.from), ...(removing ? [] : body), ...blocks.slice(r.to + 1)];
      line = (removing ? 'Removed the section \u201c' : 'Rewrote the section \u201c') + textOf(head) + '\u201d';
      break;
    }
    default: {
      const r = range(blocks, { ...e, heading: undefined }), which = r.from === r.to ? 'block ' + r.from : 'blocks ' + r.from + ' to ' + r.to;
      next = [...blocks.slice(0, r.from), ...added, ...blocks.slice(r.to + 1)];
      line = (removing ? 'Removed ' : 'Rewrote ') + which;
    }
  }
  const out = JSON.stringify({ ...doc, content: next.length ? next : [{ type: 'paragraph' }] });
  if (out.length > MAX_DOCUMENT_LENGTH) throw new EditError('that would make the document too large (250,000 character limit)');
  return { content: out, line };
}

/** A new document's content from Markdown; no Markdown makes an empty document. */
export function contentFromMarkdown(markdown: string | undefined): string {
  if (!markdown?.trim()) return EMPTY_DOCUMENT;
  const blocks = markdownToBlocks(markdown);
  return JSON.stringify({ type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] });
}
