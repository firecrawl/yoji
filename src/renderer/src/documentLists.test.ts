// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import { documentExtensions, versionTr } from './documentEditor';
import { canIndent, canOutdent } from './documentLists';
import { applyEdit } from '../../shared/agentDocuments';
import { mergeDocuments } from '../../shared/documentMerge';

type Json = Record<string, unknown>;
const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
  document.body.innerHTML = '';
});

/**
 * An outline as a document: two spaces a level, "-" bullet, "1." number, "[ ]"/"[x]" to-do, else a paragraph; "_" is an empty
 * line. A number other than 1 on a new numbered list is where it starts.
 */
function build(outline: string): Json {
  const root: Json[] = [], levels: { list: Json; owner: Json[] }[] = [];
  const para = (text: string): Json => (text === '_' ? { type: 'paragraph' } : { type: 'paragraph', content: [{ type: 'text', text }] });
  for (const line of outline.split('\n')) {
    const depth = (line.length - line.trimStart().length) / 2, m = /^(-|\d+\.|\[( |x)\]) (.*)$/.exec(line.trim());
    if (!m) { root.push(para(line.trim())); levels.length = 0; continue; }
    const type = m[1] === '-' ? 'bulletList' : m[1].endsWith('.') ? 'orderedList' : 'taskList';
    const item = type === 'taskList' ? { type: 'taskItem', attrs: { checked: m[2] === 'x' }, content: [para(m[3])] } : { type: 'listItem', content: [para(m[3])] };
    levels.length = Math.min(levels.length, depth + 1);
    let level = levels[depth];
    if (!level || (level.list.type !== type)) {
      const owner = depth ? ((levels[depth - 1].list.content as Json[]).at(-1)!.content as Json[]) : root;
      const start = type === 'orderedList' ? Number.parseInt(m[1], 10) : 1;
      level = { list: { type, ...(start !== 1 ? { attrs: { start } } : {}), content: [] }, owner };
      owner.push(level.list);
      levels[depth] = level;
    }
    (level.list.content as Json[]).push(item);
  }
  return { type: 'doc', content: root };
}

/** The document back as an outline, numbering ordered lists from their start; a line that isn't an item's first is "+ text". */
function outline(doc: PMNode): string {
  const out: string[] = [];
  const walk = (node: PMNode, depth: number) => {
    if (node.isTextblock) return void out.push(`${'  '.repeat(depth)}${node.textContent || '_'}`);
    if (!['bulletList', 'orderedList', 'taskList'].includes(node.type.name)) return node.forEach((child) => walk(child, depth));
    node.forEach((item, _offset, i) => item.forEach((child, _o, j) => {
      const mark = node.type.name === 'orderedList' ? `${(node.attrs.start as number) + i}.` : node.type.name === 'taskList' ? (item.attrs.checked ? '[x]' : '[ ]') : '-';
      if (j === 0) out.push(`${'  '.repeat(depth)}${mark} ${child.textContent || '_'}`);
      else if (child.isTextblock) out.push(`${'  '.repeat(depth + 1)}+ ${child.textContent || '_'}`);
      else walk(child, depth + 1);
    }));
  };
  doc.forEach((node) => walk(node, 0));
  while (out.at(-1) === '_') out.pop();
  return out.join('\n');
}

function mount(source: string): Editor {
  const page = document.createElement('div');
  document.body.append(page);
  const editor = new Editor({ element: page, extensions: documentExtensions(() => {}), content: build(source) });
  editors.push(editor);
  return editor;
}

const lineAt = (editor: Editor, text: string) => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => { if (at < 0 && node.isTextblock && (node.textContent || '_') === text) at = pos + 1; return at < 0; });
  if (at < 0) throw new Error(`no line ${text}`);
  return { at, size: editor.state.doc.resolve(at).parent.content.size };
};

/** A caret at the start (or end) of the line with this text, or a selection from one line's start to another's end. */
function place(editor: Editor, text: string, where: 'start' | 'end' | { to: string } = 'start') {
  const { at, size } = lineAt(editor, text);
  const to = typeof where === 'object' ? lineAt(editor, where.to) : null;
  const from = where === 'end' ? at + size : at;
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to ? to.at + to.size : from)));
}

function press(editor: Editor, key: string, shift = false): boolean {
  const event = new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true, cancelable: true });
  return !!editor.view.someProp('handleKeyDown', (handle) => handle(editor.view, event));
}

const caretLine = (editor: Editor) => `${editor.state.selection.$from.parent.textContent || '_'}@${editor.state.selection.$from.parentOffset}`;

/**
 * Presses each key and checks the outline (and where the caret is) after it; then undoes every change one at a time back
 * to the start, checking each step, and redoes them all.
 */
function keys(editor: Editor, steps: [key: string, after: string, caret?: string][]) {
  const seen = [outline(editor.state.doc)];
  for (const [key, after, at] of steps) {
    const shift = key.startsWith('Shift-');
    expect(press(editor, shift ? key.slice(6) : key, shift), key).toBe(true);
    expect(outline(editor.state.doc), `after ${key}`).toBe(after);
    if (at) expect(caretLine(editor), `caret after ${key}`).toBe(at);
    if (after !== seen.at(-1)) seen.push(after);
  }
  for (let i = seen.length - 2; i >= 0; i--) {
    expect(editor.commands.undo()).toBe(true);
    expect(outline(editor.state.doc), `undo to step ${i}`).toBe(seen[i]);
  }
  for (let i = 1; i < seen.length; i++) {
    expect(editor.commands.redo()).toBe(true);
    expect(outline(editor.state.doc), `redo to step ${i}`).toBe(seen[i]);
  }
}

const lines = (...rows: string[]) => rows.join('\n');

describe('Backspace in a nested list', () => {
  it('outdents a sub-sub item one level at a time, then makes it a paragraph, and only then joins the line above', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Book hall', '    - Catering'));
    place(editor, 'Catering');
    keys(editor, [
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hall', '  - Catering'), 'Catering@0'],
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hall', '- Catering'), 'Catering@0'],
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hall', 'Catering'), 'Catering@0'],
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hallCatering'), 'Book hallCatering@9'],
    ]);
  });

  it('outdents the item with its own children, and the items below it in its list become its children', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Book hall', '    - Catering', '      - Vegan', '    - Music', '- Budget'));
    place(editor, 'Catering');
    keys(editor, [
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hall', '  - Catering', '    - Vegan', '    - Music', '- Budget')],
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hall', '- Catering', '  - Vegan', '  - Music', '- Budget')],
    ]);
  });

  it('outdents a sub item that is first in its list, with its children', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Book hall', '  - Music', '- Budget'));
    place(editor, 'Venue');
    keys(editor, [['Backspace', lines('- Plan', '- Venue', '  - Book hall', '  - Music', '- Budget')]]);
  });

  it('turns a top-level item into a paragraph, with its children following as a list joined to the items below', () => {
    const editor = mount(lines('1. Plan', '1. Venue', '  1. Book hall', '1. Budget'));
    place(editor, 'Venue');
    keys(editor, [['Backspace', lines('1. Plan', 'Venue', '1. Book hall', '2. Budget')]]);
  });

  it('outdents an empty sub-sub item one level at a time, then removes the empty line', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Book hall', '    - _', 'Notes'));
    place(editor, '_');
    keys(editor, [
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hall', '  - _', 'Notes'), '_@0'],
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hall', '- _', 'Notes'), '_@0'],
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hall', '_', 'Notes'), '_@0'],
      ['Backspace', lines('- Plan', '  - Venue', '    - Book hall', 'Notes'), 'Book hall@9'],
    ]);
  });

  it('renumbers numbered lists as an item moves up', () => {
    const editor = mount(lines('1. Plan', '  1. Venue', '    1. Book hall', '    1. Catering', '1. Budget'));
    place(editor, 'Catering');
    keys(editor, [
      ['Backspace', lines('1. Plan', '  1. Venue', '    1. Book hall', '  2. Catering', '2. Budget')],
      ['Backspace', lines('1. Plan', '  1. Venue', '    1. Book hall', '2. Catering', '3. Budget')],
      ['Backspace', lines('1. Plan', '  1. Venue', '    1. Book hall', 'Catering', '1. Budget')],
    ]);
  });

  it('keeps a checklist item’s tick as it moves up', () => {
    const editor = mount(lines('[ ] Plan', '  [ ] Venue', '    [ ] Book hall', '    [x] Catering', '[ ] Budget'));
    place(editor, 'Catering');
    keys(editor, [
      ['Backspace', lines('[ ] Plan', '  [ ] Venue', '    [ ] Book hall', '  [x] Catering', '[ ] Budget')],
      ['Backspace', lines('[ ] Plan', '  [ ] Venue', '    [ ] Book hall', '[x] Catering', '[ ] Budget')],
    ]);
  });

  it('moves a bullet under a numbered item up into the numbered list', () => {
    const editor = mount(lines('1. Plan', '  - Venue', '    - Book hall', '    - Catering', '1. Budget'));
    place(editor, 'Catering');
    keys(editor, [
      ['Backspace', lines('1. Plan', '  - Venue', '    - Book hall', '  - Catering', '2. Budget')],
      ['Backspace', lines('1. Plan', '  - Venue', '    - Book hall', '2. Catering', '3. Budget')],
    ]);
  });

  it('turns a bullet under a to-do into a to-do as it moves up, instead of a stray line inside the to-do', () => {
    const editor = mount(lines('[ ] Plan', '  - Venue', '  - Music', '[ ] Budget'));
    place(editor, 'Music');
    keys(editor, [
      ['Backspace', lines('[ ] Plan', '  - Venue', '[ ] Music', '[ ] Budget')],
      ['Backspace', lines('[ ] Plan', '  - Venue', 'Music', '[ ] Budget')],
    ]);
  });

  it('turns a to-do under a bullet into a bullet as it moves up', () => {
    const editor = mount(lines('- Plan', '  [x] Venue', '  [x] Music', '- Budget'));
    place(editor, 'Music');
    keys(editor, [['Backspace', lines('- Plan', '  [x] Venue', '- Music', '- Budget')]]);
  });

  it('outdents on Shift-Backspace too, which a phone keyboard sends at the start of a line while it shows capitals', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Book hall', '    - Catering'));
    place(editor, 'Catering');
    keys(editor, [
      ['Shift-Backspace', lines('- Plan', '  - Venue', '    - Book hall', '  - Catering'), 'Catering@0'],
      ['Shift-Backspace', lines('- Plan', '  - Venue', '    - Book hall', '- Catering'), 'Catering@0'],
    ]);
  });

  it('leaves Backspace inside the text, and right after "- " made a list, to the editor', () => {
    const editor = mount(lines('- Plan', '  - Venue'));
    const { at } = lineAt(editor, 'Venue');
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at + 2)));
    expect(press(editor, 'Backspace')).toBe(false);
    const fresh = mount('_');
    fresh.commands.focus('start');
    for (const char of '- ') {
      const { from } = fresh.state.selection;
      if (!fresh.view.someProp('handleTextInput', (handle) => handle(fresh.view, from, from, char, () => fresh.state.tr.insertText(char, from)))) fresh.view.dispatch(fresh.state.tr.insertText(char, from));
    }
    expect(outline(fresh.state.doc)).toBe('- _');
    expect(press(fresh, 'Backspace')).toBe(true);
    expect(outline(fresh.state.doc)).toBe('- ');
  });
});

describe('Tab and Shift-Tab', () => {
  it('indent under the item above, one level a press, and stay in the editor when the item can’t go deeper', () => {
    const editor = mount(lines('- Plan', '- Venue', '- Budget'));
    place(editor, 'Budget');
    keys(editor, [
      ['Tab', lines('- Plan', '- Venue', '  - Budget'), 'Budget@0'],
      ['Tab', lines('- Plan', '- Venue', '  - Budget')],
      ['Shift-Tab', lines('- Plan', '- Venue', '- Budget')],
      ['Shift-Tab', lines('- Plan', '- Venue', '- Budget')],
    ]);
  });

  it('outdent sub-sub to sub to top and stop there, keeping children', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Catering', '      - Vegan', '    - Music'));
    place(editor, 'Catering');
    keys(editor, [
      ['Shift-Tab', lines('- Plan', '  - Venue', '  - Catering', '    - Vegan', '    - Music')],
      ['Shift-Tab', lines('- Plan', '  - Venue', '- Catering', '  - Vegan', '  - Music')],
      ['Shift-Tab', lines('- Plan', '  - Venue', '- Catering', '  - Vegan', '  - Music')],
    ]);
  });

  it('move every selected item one level, with children, and never an item outside the selection', () => {
    const editor = mount(lines('- Plan', '- Venue', '  - Book hall', '- Budget', '- Music'));
    place(editor, 'Venue', { to: 'Budget' });
    keys(editor, [
      ['Tab', lines('- Plan', '  - Venue', '    - Book hall', '  - Budget', '- Music')],
      ['Shift-Tab', lines('- Plan', '- Venue', '  - Book hall', '- Budget', '- Music')],
    ]);
    const mixed = mount(lines('- Plan', '  - Venue', '    - Catering', '  - Budget'));
    place(mixed, 'Catering', { to: 'Budget' });
    keys(mixed, [
      ['Shift-Tab', lines('- Plan', '  - Venue', '  - Catering', '- Budget')],
      ['Shift-Tab', lines('- Plan', '  - Venue', '- Catering', '- Budget')],
    ]);
  });

  it('work the same in numbered lists and checklists', () => {
    const numbered = mount(lines('1. Plan', '1. Venue', '1. Budget'));
    place(numbered, 'Venue');
    keys(numbered, [['Tab', lines('1. Plan', '  1. Venue', '2. Budget')], ['Shift-Tab', lines('1. Plan', '2. Venue', '3. Budget')]]);
    const checklist = mount(lines('[ ] Plan', '[x] Venue'));
    place(checklist, 'Venue');
    keys(checklist, [['Tab', lines('[ ] Plan', '  [x] Venue')], ['Shift-Tab', lines('[ ] Plan', '[x] Venue')], ['Shift-Tab', lines('[ ] Plan', '[x] Venue')]]);
  });

  it('back the toolbar’s indent and outdent buttons, which are off where they can’t act', () => {
    const editor = mount(lines('- Plan', '- Venue'));
    place(editor, 'Plan');
    expect([canIndent(editor.state), canOutdent(editor.state)]).toEqual([false, false]);
    place(editor, 'Venue');
    expect([canIndent(editor.state), canOutdent(editor.state)]).toEqual([true, false]);
    expect(editor.chain().focus().indentList().run()).toBe(true);
    expect(outline(editor.state.doc)).toBe(lines('- Plan', '  - Venue'));
    expect([canIndent(editor.state), canOutdent(editor.state)]).toEqual([false, true]);
    expect(editor.chain().focus().outdentList().run()).toBe(true);
    expect(outline(editor.state.doc)).toBe(lines('- Plan', '- Venue'));
    place(mount('Just text'), 'Just text');
    expect(canOutdent(editors.at(-1)!.state)).toBe(false);
  });
});

/** The top-level blocks, a list with its item count, so two lists side by side never pass for one. */
const blocks = (editor: Editor) => {
  const out: string[] = [];
  editor.state.doc.forEach((node) => out.push(node.type.name.endsWith('List') ? `${node.type.name}(${node.childCount})` : node.type.name));
  return out.join(' ');
};

describe('Tab on the first item of a list', () => {
  /** Goals shaped like a real doc: each goal is its own numbered list, the second starting at 2, with its bullets as separate lists beside it. */
  const goals = lines(
    'Goals',
    '1. Goal 1: Ship more launch films',
    '- Today: one a day',
    '- Target: ten a week',
    '- How: the post factory',
    '2. Goal 2: Make design self-serve and fast',
    '- Outcome: more requests done by others',
    '- First step: three templates live',
    'Guardrail',
  );

  it('nests bullets that sit beside a numbered list under its last goal, one press at a time, and undo restores the exact structure', () => {
    const editor = mount(goals);
    const original = editor.state.doc.toJSON();
    expect(blocks(editor)).toBe('paragraph orderedList(1) bulletList(3) orderedList(1) bulletList(2) paragraph');
    const steps: [line: string, outline: string, blocks: string][] = [
      ['Today: one a day', lines('Goals', '1. Goal 1: Ship more launch films', '  - Today: one a day', '- Target: ten a week', '- How: the post factory', '2. Goal 2: Make design self-serve and fast', '- Outcome: more requests done by others', '- First step: three templates live', 'Guardrail'), 'paragraph orderedList(1) bulletList(2) orderedList(1) bulletList(2) paragraph'],
      ['Target: ten a week', lines('Goals', '1. Goal 1: Ship more launch films', '  - Today: one a day', '  - Target: ten a week', '- How: the post factory', '2. Goal 2: Make design self-serve and fast', '- Outcome: more requests done by others', '- First step: three templates live', 'Guardrail'), 'paragraph orderedList(1) bulletList(1) orderedList(1) bulletList(2) paragraph'],
      ['How: the post factory', lines('Goals', '1. Goal 1: Ship more launch films', '  - Today: one a day', '  - Target: ten a week', '  - How: the post factory', '2. Goal 2: Make design self-serve and fast', '- Outcome: more requests done by others', '- First step: three templates live', 'Guardrail'), 'paragraph orderedList(2) bulletList(2) paragraph'],
      ['Outcome: more requests done by others', lines('Goals', '1. Goal 1: Ship more launch films', '  - Today: one a day', '  - Target: ten a week', '  - How: the post factory', '2. Goal 2: Make design self-serve and fast', '  - Outcome: more requests done by others', '- First step: three templates live', 'Guardrail'), 'paragraph orderedList(2) bulletList(1) paragraph'],
      ['First step: three templates live', lines('Goals', '1. Goal 1: Ship more launch films', '  - Today: one a day', '  - Target: ten a week', '  - How: the post factory', '2. Goal 2: Make design self-serve and fast', '  - Outcome: more requests done by others', '  - First step: three templates live', 'Guardrail'), 'paragraph orderedList(2) paragraph'],
    ];
    const seen = [original];
    for (const [line, after, shape] of steps) {
      place(editor, line);
      expect(press(editor, 'Tab'), line).toBe(true);
      expect(outline(editor.state.doc), `after Tab on ${line}`).toBe(after);
      expect(blocks(editor), `blocks after Tab on ${line}`).toBe(shape);
      expect(caretLine(editor)).toBe(`${line}@0`);
      seen.push(editor.state.doc.toJSON());
    }
    for (let i = seen.length - 2; i >= 0; i--) {
      expect(editor.commands.undo()).toBe(true);
      expect(editor.state.doc.toJSON(), `undo to step ${i}`).toEqual(seen[i]);
    }
    for (let i = 1; i < seen.length; i++) {
      expect(editor.commands.redo()).toBe(true);
      expect(editor.state.doc.toJSON(), `redo to step ${i}`).toEqual(seen[i]);
    }
  });

  it('nests a whole selected bullet list under the goal above in one step, the goals become one numbered list, and an item outdented and indented again rejoins its bullets', () => {
    const editor = mount(goals);
    place(editor, 'Today: one a day', { to: 'How: the post factory' });
    keys(editor, [['Tab', lines('Goals', '1. Goal 1: Ship more launch films', '  - Today: one a day', '  - Target: ten a week', '  - How: the post factory', '2. Goal 2: Make design self-serve and fast', '- Outcome: more requests done by others', '- First step: three templates live', 'Guardrail')]]);
    expect(blocks(editor)).toBe('paragraph orderedList(2) bulletList(2) paragraph');
    place(editor, 'Outcome: more requests done by others', { to: 'First step: three templates live' });
    expect(press(editor, 'Tab')).toBe(true);
    expect(blocks(editor)).toBe('paragraph orderedList(2) paragraph');
    place(editor, 'Target: ten a week');
    keys(editor, [
      ['Shift-Tab', lines('Goals', '1. Goal 1: Ship more launch films', '  - Today: one a day', '2. Target: ten a week', '  - How: the post factory', '3. Goal 2: Make design self-serve and fast', '  - Outcome: more requests done by others', '  - First step: three templates live', 'Guardrail')],
      ['Tab', lines('Goals', '1. Goal 1: Ship more launch films', '  - Today: one a day', '  - Target: ten a week', '    - How: the post factory', '2. Goal 2: Make design self-serve and fast', '  - Outcome: more requests done by others', '  - First step: three templates live', 'Guardrail')],
    ]);
  });

  it('stays put, still in the editor, when no list sits right above', () => {
    const editor = mount(goals);
    place(editor, 'Goal 1: Ship more launch films');
    keys(editor, [['Tab', outline(editor.state.doc)], ['Shift-Tab', outline(editor.state.doc)]]);
    expect(canIndent(editor.state)).toBe(false);
  });

  it('nests a numbered goal under the bullet above it, and the bullet lists around it join', () => {
    const editor = mount(goals);
    place(editor, 'Goal 2: Make design self-serve and fast');
    keys(editor, [['Tab', lines('Goals', '1. Goal 1: Ship more launch films', '- Today: one a day', '- Target: ten a week', '- How: the post factory', '  1. Goal 2: Make design self-serve and fast', '- Outcome: more requests done by others', '- First step: three templates live', 'Guardrail')]]);
    expect(blocks(editor)).toBe('paragraph orderedList(1) bulletList(5) paragraph');
  });

  it('joins a numbered list that starts at 2 onto the one above, so the items after it number on', () => {
    const editor = mount(lines('1. Plan', '2. Venue', '- note', '1. Budget'));
    place(editor, 'note');
    keys(editor, [['Tab', lines('1. Plan', '2. Venue', '  - note', '3. Budget')]]);
    expect(blocks(editor)).toBe('orderedList(3) paragraph');
    const split = mount(lines('1. Plan', '- note', '2. Venue', '3. Budget'));
    place(split, 'Venue');
    keys(split, [['Tab', lines('1. Plan', '- note', '  1. Venue', '2. Budget')]]);
  });

  it('works across every kind of list and at any depth', () => {
    const numbered = mount(lines('- Plan', '1. Venue', '1. Budget'));
    place(numbered, 'Venue');
    keys(numbered, [['Tab', lines('- Plan', '  1. Venue', '1. Budget')], ['Tab', lines('- Plan', '  1. Venue', '1. Budget')], ['Shift-Tab', lines('- Plan', '- Venue', '1. Budget')]]);
    const todo = mount(lines('1. Plan', '[ ] Venue', '[x] Budget'));
    place(todo, 'Budget');
    keys(todo, [['Tab', lines('1. Plan', '[ ] Venue', '  [x] Budget')]]);
    place(todo, 'Venue');
    keys(todo, [['Tab', lines('1. Plan', '  [ ] Venue', '    [x] Budget')]]);
    const joins = mount(lines('1. Plan', '  - Venue', '1. Budget'));
    place(joins, 'Budget');
    keys(joins, [['Tab', lines('1. Plan', '  - Venue', '  - Budget')], ['Shift-Tab', lines('1. Plan', '  - Venue', '2. Budget')]]);
    const ticks = mount(lines('- Plan', '  [x] Venue', '- Music'));
    place(ticks, 'Music');
    keys(ticks, [['Tab', lines('- Plan', '  [x] Venue', '  [ ] Music')]]);
    const nested = mount(lines('- Plan', '  - Venue', '  1. Book hall', '  1. Catering'));
    place(nested, 'Book hall');
    keys(nested, [['Tab', lines('- Plan', '  - Venue', '    1. Book hall', '  1. Catering')]]);
  });

  it('backs the toolbar’s indent button, which turns on for a first item with a list above', () => {
    const editor = mount(goals);
    place(editor, 'Today: one a day');
    expect([canIndent(editor.state), canOutdent(editor.state)]).toEqual([true, false]);
    expect(editor.chain().focus().indentList().run()).toBe(true);
    expect(blocks(editor)).toBe('paragraph orderedList(1) bulletList(2) orderedList(1) bulletList(2) paragraph');
    expect([canIndent(editor.state), canOutdent(editor.state)]).toEqual([false, true]);
    expect(editor.chain().focus().outdentList().run()).toBe(true);
    expect(outline(editor.state.doc)).toBe(lines('Goals', '1. Goal 1: Ship more launch films', '2. Today: one a day', '- Target: ten a week', '- How: the post factory', '2. Goal 2: Make design self-serve and fast', '- Outcome: more requests done by others', '- First step: three templates live', 'Guardrail'));
  });
});

describe('Enter in a nested list', () => {
  it('on an empty item outdents it one level, and at the top leaves the list', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Book hall', '    - _', '  - Music'));
    place(editor, '_');
    keys(editor, [
      ['Enter', lines('- Plan', '  - Venue', '    - Book hall', '  - _', '  - Music'), '_@0'],
      ['Enter', lines('- Plan', '  - Venue', '    - Book hall', '- _', '  - Music'), '_@0'],
      ['Enter', lines('- Plan', '  - Venue', '    - Book hall', '_', '- Music'), '_@0'],
    ]);
  });

  it('does the same in numbered lists and checklists', () => {
    const numbered = mount(lines('1. Plan', '  1. _', '1. Budget'));
    place(numbered, '_');
    keys(numbered, [['Enter', lines('1. Plan', '2. _', '3. Budget')], ['Enter', lines('1. Plan', '_', '1. Budget')]]);
    const checklist = mount(lines('[ ] Plan', '  [ ] Venue', '    [ ] _', 'Notes'));
    place(checklist, '_');
    keys(checklist, [['Enter', lines('[ ] Plan', '  [ ] Venue', '  [ ] _', 'Notes')], ['Enter', lines('[ ] Plan', '  [ ] Venue', '[ ] _', 'Notes')], ['Enter', lines('[ ] Plan', '  [ ] Venue', '_', 'Notes')]]);
  });

  it('at the end of an item with children starts its first child, so the children keep their parent', () => {
    const editor = mount(lines('- Plan', '  - Venue', '- Budget'));
    place(editor, 'Plan', 'end');
    keys(editor, [['Enter', lines('- Plan', '  - _', '  - Venue', '- Budget'), '_@0']]);
  });
});

describe('Delete at the end of a line', () => {
  it('pulls a sub item up onto its parent; its children take its place', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Book hall', '  - Music'));
    place(editor, 'Plan', 'end');
    keys(editor, [['Delete', lines('- PlanVenue', '  - Book hall', '  - Music'), 'PlanVenue@4']]);
  });

  it('pulls a sub-sub item up onto its parent', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Catering', '      - Vegan', '  - Music'));
    place(editor, 'Venue', 'end');
    keys(editor, [['Delete', lines('- Plan', '  - VenueCatering', '    - Vegan', '  - Music'), 'VenueCatering@5']]);
  });

  it('pulls the next sibling up, its children keeping their level', () => {
    const editor = mount(lines('1. Plan', '1. Venue', '  1. Book hall', '1. Budget'));
    place(editor, 'Plan', 'end');
    keys(editor, [['Delete', lines('1. PlanVenue', '  1. Book hall', '2. Budget')]]);
  });

  it('pulls a higher item up onto a deep one, its children keeping their level', () => {
    const editor = mount(lines('- Plan', '  - Venue', '    - Catering', '- Budget', '  - Rent'));
    place(editor, 'Catering', 'end');
    keys(editor, [['Delete', lines('- Plan', '  - Venue', '    - CateringBudget', '  - Rent')]]);
  });

  it('pulls a list’s first item up onto the paragraph above it', () => {
    const editor = mount(lines('Notes', '- Plan', '  - Venue'));
    place(editor, 'Notes', 'end');
    keys(editor, [['Delete', lines('NotesPlan', '- Venue')]]);
  });
});

describe('nested lists through yoji Agent’s merge', () => {
  it('keep their exact structure when an agent edit and a list edit meet', () => {
    const editor = mount(lines('Intro', '1. Plan', '  - Venue', '    [x] Book hall', '    [ ] Catering', '1. Budget'));
    place(editor, 'Catering');
    const base = JSON.stringify(editor.getJSON());
    press(editor, 'Backspace');
    const local = JSON.stringify(editor.getJSON());
    const remote = applyEdit(base, { action: 'append', markdown: 'Risks' }).content;
    const merged = mergeDocuments({ title: 'Plan', content: base }, { title: 'Plan', content: local }, { title: 'Plan', content: remote })!;
    expect(merged.kept).toBe(0);
    const tr = versionTr(editor.state, JSON.parse(merged.draft.content) as Json)!;
    editor.view.dispatch(tr);
    expect(outline(editor.state.doc)).toBe(lines('Intro', '1. Plan', '  - Venue', '    [x] Book hall', '  - Catering', '2. Budget', 'Risks'));
  });
});
