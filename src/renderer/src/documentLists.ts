import { Extension, type Editor } from '@tiptap/core';
import { Fragment, type Node as PMNode, type NodeType } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Transform } from '@tiptap/pm/transform';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    yojiLists: { indentList: () => ReturnType; outdentList: () => ReturnType };
  }
}

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']), ITEMS = new Set(['listItem', 'taskItem']);
const isList = (node: PMNode) => LISTS.has(node.type.name);
const isItem = (node: PMNode) => ITEMS.has(node.type.name);

/** A list item in the document: where it starts, and the list (and the item around that list, if any) it sits in. */
interface Item { pos: number; node: PMNode; listPos: number; list: PMNode; index: number; parentPos: number | null; parent: PMNode | null }

function itemAt(doc: PMNode, pos: number): Item | null {
  const $pos = doc.resolve(pos), node = $pos.nodeAfter;
  if (!node || !isItem(node) || !isList($pos.parent)) return null;
  const listPos = $pos.before(), $list = doc.resolve(listPos), up = $list.parent;
  const nested = $list.depth > 0 && isItem(up);
  return { pos, node, listPos, list: $pos.parent, index: $pos.index(), parentPos: nested ? $list.before() : null, parent: nested ? up : null };
}

/** Adjacent lists of the same kind become one, so an outdented item's children and the items that followed it read as one list. */
function joinLists(nodes: readonly PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (last && isList(node) && last.type === node.type) out[out.length - 1] = last.type.create(last.attrs, last.content.append(node.content));
    else out.push(node);
  }
  return out;
}

const children = (node: PMNode, from = 0, to = node.childCount) => { const out: PMNode[] = []; for (let i = from; i < to; i++) out.push(node.child(i)); return out; };

/** The same item as another kind (a bullet moving into a checklist becomes a to-do, and back); a to-do keeps its tick. */
function asItem(item: PMNode, type: NodeType, content: readonly PMNode[]): PMNode {
  const attrs = type === item.type ? item.attrs : type.name === 'taskItem' ? { checked: false } : null;
  return type.createChecked(attrs, Fragment.from(joinLists(content)), item.marks);
}

/** The item type a list holds. */
const itemType = (list: PMNode): NodeType => list.type.contentMatch.defaultType ?? list.child(0).type;

/** Where a position sits as (textblock number, offset), which survives any indent or outdent: they never reorder text. */
function textAnchor(doc: PMNode, pos: number): [number, number] {
  let n = -1, found: [number, number] | null = null;
  doc.descendants((node, at) => {
    if (found) return false;
    if (!node.isTextblock) return true;
    n++;
    if (pos >= at + 1 && pos <= at + 1 + node.content.size) found = [n, pos - at - 1];
    return false;
  });
  return found ?? [n, 0];
}

function fromAnchor(doc: PMNode, [index, offset]: [number, number]): number {
  let n = -1, pos = 1;
  doc.descendants((node, at) => {
    if (n >= index) return false;
    if (!node.isTextblock) return true;
    if (++n === index) pos = at + 1 + Math.min(offset, node.content.size);
    return false;
  });
  return pos;
}

/** The items the selection covers, outermost only: an item moves with its parent when both are selected. */
function selectedItems(state: EditorState): Item[] {
  const { doc, selection } = state, seen = new Set<number>(), items: Item[] = [];
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (!node.isTextblock) return true;
    const $pos = doc.resolve(pos + 1);
    for (let depth = $pos.depth - 1; depth > 0; depth--) {
      if (!isItem($pos.node(depth))) continue;
      const at = $pos.before(depth);
      if (!seen.has(at)) { seen.add(at); const item = itemAt(doc, at); if (item) items.push(item); }
      break;
    }
    return false;
  });
  return items.filter((item) => !items.some((other) => other !== item && other.pos < item.pos && item.pos < other.pos + other.node.nodeSize));
}

/** Outdents the item one level: it lands right after the item it was nested in, keeping its own children, and the items below it in its list become its children. */
function liftItem(tr: Transform, item: Item): boolean {
  if (!item.parent || item.parentPos === null) return false;
  const { node, list, index, parent, parentPos } = item;
  const outer = tr.doc.resolve(parentPos).parent, at = tr.doc.resolve(item.listPos).index();
  const after = children(list, index + 1), tail = children(parent, at + 1);
  const moved = asItem(node, itemType(outer), [...children(node), ...(after.length ? [list.type.create(list.attrs, after)] : []), ...tail]);
  const before = children(list, 0, index);
  const kept = parent.type.createChecked(parent.attrs, [...children(parent, 0, at), ...(before.length ? [list.type.create(list.attrs, before)] : [])], parent.marks);
  tr.replaceWith(parentPos, parentPos + parent.nodeSize, [kept, moved]);
  return true;
}

/** A top-level item becomes a plain paragraph where it stands; its children follow it as a list, joined with the items below. */
function unwrapItem(tr: Transform, item: Item): boolean {
  if (item.parent) return false;
  const { node, list, index, listPos } = item;
  const container = tr.doc.resolve(listPos).parent;
  const before = children(list, 0, index), after = children(list, index + 1);
  const nodes = [...(before.length ? [list.type.create(list.attrs, before)] : []), ...joinLists([...children(node), ...(after.length ? [list.type.create(list.attrs, after)] : [])])];
  const $list = tr.doc.resolve(listPos), i = $list.index();
  if (!container.canReplace(i, i + 1, Fragment.from(nodes))) return false;
  tr.replaceWith(listPos, listPos + list.nodeSize, nodes);
  return true;
}

/**
 * The item above with the moving items added as its last children. When it already ends in a sub list they join that
 * list and take its kind, so an item outdented and indented again lands back among its old siblings.
 */
function withChildren(above: PMNode, list: PMNode, moving: PMNode[]): PMNode {
  const end = above.lastChild;
  const content = end && isList(end)
    ? [...children(above, 0, above.childCount - 1), end.type.create(end.attrs, end.content.append(Fragment.from(moving.map((item) => asItem(item, itemType(end), children(item))))))]
    : [...children(above), list.type.create(null, moving)];
  return above.type.createChecked(above.attrs, content, above.marks);
}

/**
 * Indents a run of sibling items into the item above them, as its last children. A run that starts its list goes under the
 * last item of the list right above, of any kind; the lists then left side by side join when they're the same kind, so a
 * numbered list split by a bullet list numbers on. False when there's no item above.
 */
function sinkItems(tr: Transform, run: Item[]): boolean {
  const first = run[0], last = run[run.length - 1], { list } = first, moving = run.map((item) => item.node);
  if (first.index > 0) {
    const above = list.child(first.index - 1);
    tr.replaceWith(first.pos - above.nodeSize, last.pos + last.node.nodeSize, withChildren(above, list, moving));
    return true;
  }
  const $list = tr.doc.resolve(first.listPos), container = $list.parent, i = $list.index();
  const prev = i > 0 ? container.child(i - 1) : null;
  if (!prev || !isList(prev) || !prev.lastChild) return false;
  const rest = children(list, last.index + 1), next = rest.length ? null : container.maybeChild(i + 1);
  const joined = prev.type.create(prev.attrs, prev.content.replaceChild(prev.childCount - 1, withChildren(prev.lastChild, list, moving)));
  const nodes = joinLists([joined, ...(rest.length ? [list.type.create(list.attrs, rest)] : []), ...(next && isList(next) ? [next] : [])]);
  const from = first.listPos - prev.nodeSize, to = first.listPos + list.nodeSize + (next && isList(next) ? next.nodeSize : 0);
  if (!container.canReplace(i - 1, i + (next && isList(next) ? 2 : 1), Fragment.from(nodes))) return false;
  tr.replaceWith(from, to, nodes);
  return true;
}

/** Runs of selected items that share a list, last run first so earlier positions stay put. */
function runs(items: Item[]): Item[][] {
  const out: Item[][] = [];
  for (const item of items) {
    const run = out[out.length - 1];
    if (run && run[0].listPos === item.listPos) run.push(item);
    else out.push([item]);
  }
  return out.reverse();
}

type Change = (tr: Transform, items: Item[]) => boolean;
const listEditKey = new PluginKey('yoji-list-edit');

/** Marks a list edit as its own undo step: it starts a new one, and so does whatever comes next. */
const ownStep = (tr: Transaction) => closeHistory(tr).setMeta(listEditKey, true).scrollIntoView();

/** Applies a change to the selected items into \`tr\` as one undo step, with the selection back on the same text; without \`tr\` it only checks. */
function change(state: EditorState, tr: Transaction | undefined, items: Item[], apply: Change): boolean {
  if (!items.length) return false;
  const work = new Transform(state.doc);
  try { if (!apply(work, items) || !work.docChanged) return false; } catch { return false; }
  if (!tr) return true;
  const anchor = textAnchor(state.doc, state.selection.anchor), head = textAnchor(state.doc, state.selection.head);
  work.steps.forEach((step) => tr.step(step));
  ownStep(tr.setSelection(TextSelection.create(tr.doc, fromAnchor(tr.doc, anchor), fromAnchor(tr.doc, head))));
  return true;
}

const indent: Change = (tr, items) => runs(items).reduce((done, run) => {
  const fresh = run.map((item) => itemAt(tr.doc, item.pos)).filter((item): item is Item => !!item);
  return (fresh.length === run.length && sinkItems(tr, fresh)) || done;
}, false);

/** Outdents each selected item one level, bottom up; top-level items stay unless `unwrap` lets them become paragraphs. */
const outdent = (unwrap: boolean): Change => (tr, items) => [...items].reverse().reduce((done, item) => {
  const fresh = itemAt(tr.doc, item.pos);
  if (!fresh) return done;
  return (fresh.parent ? liftItem(tr, fresh) : unwrap && unwrapItem(tr, fresh)) || done;
}, false);

export function canIndent(state: EditorState): boolean { return change(state, undefined, selectedItems(state), indent); }
export function canOutdent(state: EditorState): boolean { return change(state, undefined, selectedItems(state), outdent(false)); }
const inList = (state: EditorState) => selectedItems(state).length > 0;

/** The item whose first line holds a collapsed caret at its very start, or null. */
function itemStart(state: EditorState): Item | null {
  const { selection } = state, { $from } = selection;
  if (!selection.empty || !(selection instanceof TextSelection) || $from.parentOffset > 0 || $from.depth < 2) return null;
  if (!isItem($from.node(-1)) || $from.index(-1) !== 0) return null;
  return itemAt(state.doc, $from.before(-1));
}

/** Backspace at the start of an item, or on an empty one, outdents it one level; a top-level item becomes a paragraph. */
export function backspaceItem(state: EditorState, tr?: Transaction): boolean {
  const item = itemStart(state);
  return !!item && change(state, tr, [item], outdent(true));
}

/** Enter on an empty item outdents it one level; at the top level it leaves the list. */
export function enterEmptyItem(state: EditorState, tr?: Transaction): boolean {
  const item = itemStart(state);
  return !!item && state.selection.$from.parent.content.size === 0 && change(state, tr, [item], outdent(true));
}

/** Enter in the first line of an item that has children starts a new first child below it, carrying the text after the caret, so the children keep their parent. */
export function enterAboveChildren(state: EditorState, tr?: Transaction): boolean {
  const { selection } = state, { $from } = selection;
  if (!selection.empty || !(selection instanceof TextSelection) || $from.depth < 2 || $from.parent.content.size === 0) return false;
  const item = $from.node(-1), sub = item.maybeChild(1);
  if (!isItem(item) || $from.index(-1) !== 0 || !sub || !isList(sub)) return false;
  const line = $from.parent, end = $from.end(), at = $from.after() + 1;
  const type = itemType(sub), first = type.createAndFill(type.name === 'taskItem' ? { checked: false } : null, line.type.create(line.attrs, line.content.cut($from.parentOffset)));
  if (!first) return false;
  const work = new Transform(state.doc);
  const into = work.delete($from.pos, end).mapping.map(at);
  work.insert(into, first);
  if (!tr) return true;
  work.steps.forEach((step) => tr.step(step));
  ownStep(tr.setSelection(TextSelection.create(tr.doc, into + 2)));
  return true;
}

/**
 * Delete at the end of a line pulls the next list item's text up onto it. That item's children keep their level under the
 * item above them, or take its place when there's none (its parent line was the one that absorbed it).
 */
export function deleteIntoItem(state: EditorState, tr?: Transaction): boolean {
  const { selection, doc } = state, { $from } = selection;
  const line = $from.parent;
  if (!selection.empty || !line.isTextblock || line.type.spec.code || $from.parentOffset !== line.content.size) return false;
  let pos = $from.after();
  for (;;) {
    if (pos >= doc.content.size) return false;
    const $pos = doc.resolve(pos), next = $pos.nodeAfter;
    if (!next) {
      if (!isItem($pos.parent) && !isList($pos.parent)) return false;
      pos++;
      continue;
    }
    if (isList(next) || isItem(next)) { pos++; continue; }
    if (!next.isTextblock || next.type.name !== 'paragraph') return false;
    break;
  }
  const $next = doc.resolve(pos + 1);
  if ($next.depth < 2 || !isItem($next.node(-1)) || $next.index(-1) !== 0) return false;
  const item = itemAt(doc, $next.before(-1));
  if (!item || !line.type.validContent(line.content.append($next.parent.content))) return false;
  const caret = $from.pos, work = new Transform(doc);
  work.insert(caret, $next.parent.content);
  const moved = itemAt(work.doc, work.mapping.map(item.pos));
  if (!moved) return false;
  const rest = children(moved.node, 1);
  if (moved.index > 0) {
    const above = moved.list.child(moved.index - 1), abovePos = moved.pos - above.nodeSize;
    try { work.replaceWith(abovePos, moved.pos + moved.node.nodeSize, above.type.createChecked(above.attrs, joinLists([...children(above), ...rest]), above.marks)); } catch { return false; }
  } else {
    const after = children(moved.list, 1);
    const nodes = joinLists([...rest, ...(after.length ? [moved.list.type.create(moved.list.attrs, after)] : [])]);
    const $list = work.doc.resolve(moved.listPos), i = $list.index();
    if (!$list.parent.canReplace(i, i + 1, Fragment.from(nodes))) return false;
    work.replaceWith(moved.listPos, moved.listPos + moved.list.nodeSize, nodes);
  }
  if (!tr) return true;
  work.steps.forEach((step) => tr.step(step));
  ownStep(tr.setSelection(TextSelection.create(tr.doc, caret)));
  return true;
}

/**
 * Nested list editing, three levels and more, for bullets, numbers and checklists alike: Backspace and Enter on an item
 * outdent it one level, Tab and Shift-Tab move every selected item one level and stay in the editor when they can't, and
 * Delete pulls the next item up. Each is one undo step.
 */
export const ListEditing = Extension.create({
  name: 'yojiLists',
  priority: 150,
  addCommands() {
    return {
      indentList: () => ({ state, tr, dispatch }) => change(state, dispatch && tr, selectedItems(state), indent),
      outdentList: () => ({ state, tr, dispatch }) => change(state, dispatch && tr, selectedItems(state), outdent(false)),
    };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      key: listEditKey,
      appendTransaction: (trs, _old, state) => (trs.some((tr) => tr.getMeta(listEditKey)) ? closeHistory(state.tr).setMeta('addToHistory', false) : null),
    })];
  },
  addKeyboardShortcuts() {
    const backspace = ({ editor }: { editor: Editor }) => editor.commands.undoInputRule() || editor.commands.command(({ state, tr, dispatch }) => backspaceItem(state, dispatch && tr));
    const forward = ({ editor }: { editor: Editor }) => editor.commands.command(({ state, tr, dispatch }) => deleteIntoItem(state, dispatch && tr));
    return {
      Backspace: backspace,
      'Mod-Backspace': backspace,
      /** A phone keyboard showing capitals, as it does at the start of a line, sends its delete as Shift-Backspace. */
      'Shift-Backspace': backspace,
      Delete: forward,
      'Mod-Delete': forward,
      Enter: ({ editor }) => editor.commands.command(({ state, tr, dispatch }) => enterEmptyItem(state, dispatch && tr) || enterAboveChildren(state, dispatch && tr)),
      Tab: ({ editor }) => inList(editor.state) && (editor.commands.indentList() || true),
      'Shift-Tab': ({ editor }) => inList(editor.state) && (editor.commands.outdentList() || true),
    };
  },
});
