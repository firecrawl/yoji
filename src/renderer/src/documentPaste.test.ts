// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { undo } from '@tiptap/pm/history';
import { documentExtensions, linkPendingKey, markLinkPending, type SlashState } from './documentEditor';

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
  document.body.innerHTML = '';
});

function mount(text: string, onSlash: (state: SlashState | null) => void = () => {}) {
  const page = document.createElement('div');
  document.body.append(page);
  const editor = new Editor({ element: page, extensions: documentExtensions(onSlash), content: { type: 'doc', content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }] } });
  editors.push(editor);
  return editor;
}

const paste = (editor: Editor, text: string) => {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { types: ['text/plain'], files: [], items: [], getData: (type: string) => (type === 'text/plain' ? text : '') } });
  editor.view.dom.dispatchEvent(event);
};

const links = (editor: Editor) => {
  const found: { text: string; href: string }[] = [];
  editor.state.doc.descendants((node) => {
    const mark = node.marks.find((m) => m.type.name === 'link');
    if (node.isText && mark) found.push({ text: node.text!, href: mark.attrs.href as string });
  });
  return found;
};

describe('pasting a web address', () => {
  it('links the whole address at the caret, even when the text before it ends the same way', () => {
    const editor = mount('Review the cut see');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    paste(editor, ' https://studiolumen.example/bare');
    expect(editor.state.doc.textContent).toBe('Review the cut see https://studiolumen.example/bare');
    expect(links(editor)).toEqual([{ text: 'https://studiolumen.example/bare', href: 'https://studiolumen.example/bare' }]);
    const cut = mount('Review the cut');
    cut.commands.setTextSelection(cut.state.doc.content.size - 1);
    paste(cut, 'https://studiolumen.example/cut');
    expect(links(cut)).toEqual([{ text: 'https://studiolumen.example/cut', href: 'https://studiolumen.example/cut' }]);
  });

  it('is one undo step that takes the address and its link back', () => {
    const editor = mount('See');
    editor.commands.setTextSelection(4);
    paste(editor, ' www.studiolumen.example/orbit');
    expect(links(editor)).toEqual([{ text: 'www.studiolumen.example/orbit', href: 'https://www.studiolumen.example/orbit' }]);
    undo(editor.state, editor.view.dispatch);
    expect(editor.state.doc.textContent).toBe('See');
    expect(links(editor)).toEqual([]);
  });

  it('links selected text instead of replacing it, and leaves text that only mentions an address to Markdown and Tiptap', () => {
    const editor = mount('Review the cut');
    editor.commands.setTextSelection({ from: 12, to: 15 });
    paste(editor, 'https://studiolumen.example/cut');
    expect(editor.state.doc.textContent).toBe('Review the cut');
    expect(links(editor)).toEqual([{ text: 'cut', href: 'https://studiolumen.example/cut' }]);
    const words = mount('');
    paste(words, '**Bold** and https://studiolumen.example');
    expect(words.state.doc.textContent).toContain('Bold and');
  });
});

describe('the text a link is being added to', () => {
  it('stays drawn as selected while the link field has focus, outside the undo history', () => {
    const editor = mount('A 30 second film');
    markLinkPending(editor, { from: 1, to: 12 });
    const marked = editor.view.dom.querySelector('.docs-link-pending');
    expect(marked?.textContent).toBe('A 30 second');
    expect(linkPendingKey.getState(editor.state)?.find()).toHaveLength(1);
    editor.commands.insertContentAt(1, 'Now ');
    expect(editor.view.dom.querySelector('.docs-link-pending')?.textContent).toBe('A 30 second');
    markLinkPending(editor, null);
    expect(editor.view.dom.querySelector('.docs-link-pending')).toBeNull();
    undo(editor.state, editor.view.dispatch);
    expect(editor.state.doc.textContent).toBe('A 30 second film');
  });
});

describe('the / menu', () => {
  it('moves its highlight to the item under the pointer, and Enter picks that item', async () => {
    let menu: SlashState | null = null;
    const editor = mount('', (state) => { menu = state; });
    editor.commands.insertContent('/');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(menu).not.toBeNull();
    const heading = menu!.items.findIndex((item) => item.id === 'heading2');
    menu!.select?.(heading);
    expect(menu!.selected).toBe(heading);
    menu!.select?.(999);
    expect(menu!.selected).toBe(heading);
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(editor.getJSON().content?.[0]).toMatchObject({ type: 'heading', attrs: { level: 2 } });
  });
});
