// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { documentExtensions } from './documentEditor';
import { ProposalDiff, showReview, shownHunks, type Decided, type Review } from './proposalDiff';
import { applyHunks, blockKey, buildHunks, type HunkState } from '../../shared/docReview';
import { markdownToBlocks } from '../../shared/agentDocuments';

const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const head = (text: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
const item = (text: string) => ({ type: 'listItem', content: [para(text)] });
const doc = (...blocks: object[]) => JSON.stringify({ type: 'doc', content: blocks });
const BASE = doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Owners'), { type: 'bulletList', content: [item('Odette writes'), item('Bram cuts')] }, head('Notes'), para('Keep it short.'));
const NEXT = doc(head('Launch plan', 1), para('Ship the teaser on Thursday.'), head('Owners'), { type: 'bulletList', content: [item('Odette writes'), item('Bram cuts'), item('Ines books the room')] }, head('Risks'), para('Rain on Monday.'), head('Notes'));
const HUNKS = buildHunks(BASE, NEXT);

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
  document.body.innerHTML = '';
});

function mount(decide: (review: Review, decision: 'accept' | 'reject', hunks: number[]) => Promise<Decided>) {
  const shell = document.createElement('div'), page = document.createElement('div');
  shell.append(page);
  document.body.append(shell);
  const editor = new Editor({ element: page, extensions: [ProposalDiff.configure({ decide, onError: () => undefined, barHost: () => shell }), ...documentExtensions(() => {})], content: JSON.parse(BASE) });
  editors.push(editor);
  const review = (states: HunkState[] = HUNKS.map(() => 'pending')): Review => ({ id: 'm1:c1', base: BASE, hunks: HUNKS.map((h, i) => ({ ...h, state: states[i]! })) });
  return { editor, shell, review, dom: editor.view.dom as HTMLElement };
}

/** Points at a hunk the way the mouse does, and answers the pill that shows for it. */
function pointAt(shell: HTMLElement, dom: HTMLElement, hunk: number): HTMLElement {
  dom.querySelector('[data-hunk="' + hunk + '"]')!.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  return shell.querySelector('.pd-pill') as HTMLElement;
}
const press = (target: EventTarget, key: string, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

describe('a proposal drawn in the page', () => {
  it('strikes out and highlights words in place, marks added list items and blocks, and puts Accept and Reject under each hunk', () => {
    const { editor, dom, shell, review } = mount(async () => ({ ok: true, step: 's1', stale: [] }));
    showReview(editor, review());
    expect(HUNKS).toHaveLength(3);
    expect(shownHunks(editor.state).map((h) => h.mode)).toEqual(['pending', 'pending', 'pending']);
    expect([...dom.querySelectorAll('.pd-del-text')].map((e) => e.textContent)).toEqual(['Friday']);
    expect([...dom.querySelectorAll('.pd-add-text')].map((e) => e.textContent)).toEqual(['Thursday']);
    expect([...dom.querySelectorAll('li.pd-add')].map((e) => e.textContent)).toEqual(['Ines books the room']);
    expect([...dom.querySelectorAll('h2.pd-add, p.pd-add')].map((e) => e.textContent)).toEqual(['Risks', 'Rain on Monday.']);
    expect([...dom.querySelectorAll('p.pd-del')].map((e) => e.textContent)).toEqual(['Keep it short.']);
    expect(shell.querySelector('.pd-pill.on')).toBeNull();
    expect(shell.querySelector('.pd-rule')).toBeNull();
    expect(shell.querySelector('.pd-bar.on .pd-count')?.textContent).toBe('1 of 3');
    expect(editor.getJSON()).toEqual(JSON.parse(BASE));
    expect(editor.isEditable).toBe(true);
  });

  it('shows an edit of more than one word as the whole old block and the whole new one, and the pill on its first block', () => {
    const next = doc(head('Launch plan', 1), para('Ship the teaser on launch day, with the press kit.'), head('Owners'), { type: 'bulletList', content: [item('Odette writes the script and the captions'), item('Bram cuts')] }, head('Notes'), para('Keep it short.'));
    const hunks = buildHunks(BASE, next);
    const { editor, dom, shell } = mount(async () => ({ ok: true, step: null, stale: [] }));
    showReview(editor, { id: 'm1:c2', base: BASE, hunks: hunks.map((h) => ({ ...h, state: 'pending' as const })) });
    expect(dom.querySelector('.pd-del-text, .pd-add-text')).toBeNull();
    expect([...dom.querySelectorAll('p.pd-del')].map((e) => e.textContent)).toEqual(['Ship the teaser on Friday.']);
    expect([...dom.querySelectorAll('p.pd-add')].map((e) => e.textContent)).toEqual(['Ship the teaser on launch day, with the press kit.']);
    expect([...dom.querySelectorAll('li.pd-del')].map((e) => e.textContent)).toEqual(['Odette writes']);
    expect([...dom.querySelectorAll('li.pd-add')].map((e) => e.textContent)).toEqual(['Odette writes the script and the captions']);
    const old = dom.querySelector('p.pd-del') as HTMLElement;
    expect(old.nextElementSibling?.matches('p.pd-add')).toBe(true);
    expect(pointAt(shell, dom, Number(old.dataset.hunk)).dataset.hunk).toBe(old.dataset.hunk);
  });

  it('shows an accepted hunk as its result at once, and the server version lands without a change', async () => {
    let answer: (d: Decided) => void = () => undefined;
    const decide = vi.fn(() => new Promise<Decided>((r) => { answer = r; }));
    const { editor, dom, shell, review } = mount(decide);
    showReview(editor, review());
    (pointAt(shell, dom, 0).querySelector('.pd-icon.acc') as HTMLButtonElement).click();
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1:c1' }), 'accept', [0]);
    expect(dom.querySelector('.pd-del-text')).toBeNull();
    expect(dom.querySelector('.pd-landed-text')?.textContent).toBe('Thursday');
    expect(shownHunks(editor.state).filter((h) => h.mode === 'pending')).toHaveLength(2);
    answer({ ok: true, step: 's1', stale: [] });
    await Promise.resolve();
    showReview(editor, review(['accepted', 'pending', 'pending']));
    expect(dom.querySelector('.pd-landed-text')?.textContent).toBe('Thursday');
    editor.commands.setContent(JSON.parse(applyHunks(BASE, BASE, [HUNKS[0]!]).content), { emitUpdate: false });
    expect(dom.querySelector('.pd-landed-text')).toBeNull();
    expect(dom.children[1]?.textContent).toBe('Ship the teaser on Thursday.');
    expect(shownHunks(editor.state).map((h) => [h.id, h.mode])).toEqual([[1, 'pending'], [2, 'pending']]);
  });

  it('never flashes an accepted hunk as stale when the saved page lands before the server marks it accepted', async () => {
    const { editor, dom, shell, review } = mount(async () => ({ ok: true, step: 's1', stale: [] }));
    showReview(editor, review());
    (pointAt(shell, dom, 0).querySelector('.pd-icon.acc') as HTMLButtonElement).click();
    await Promise.resolve();
    editor.commands.setContent(JSON.parse(applyHunks(BASE, BASE, [HUNKS[0]!]).content), { emitUpdate: false });
    expect(dom.querySelector('.pd-stale')).toBeNull();
    expect(shownHunks(editor.state).map((h) => [h.id, h.mode])).toEqual([[1, 'pending'], [2, 'pending']]);
    showReview(editor, review(['accepted', 'pending', 'pending']));
    expect(shownHunks(editor.state).map((h) => [h.id, h.mode])).toEqual([[1, 'pending'], [2, 'pending']]);
  });

  it('accepts all and rejects all through one call each, and leaves a rejected hunk as the page was', async () => {
    const decide = vi.fn(async () => ({ ok: true, step: 's', stale: [] }));
    const { editor, dom, shell, review } = mount(decide);
    showReview(editor, review());
    (pointAt(shell, dom, 1).querySelector('.pd-icon.rej') as HTMLButtonElement).click();
    expect(decide).toHaveBeenLastCalledWith(expect.anything(), 'reject', [1]);
    expect(dom.querySelector('li.pd-add')).toBeNull();
    expect(dom.querySelector('.pd-del-text')).not.toBeNull();
    (shell.querySelector('.pd-bar .pd-btn.acc') as HTMLButtonElement).click();
    expect(decide).toHaveBeenLastCalledWith(expect.anything(), 'accept', [0, 2]);
    expect(shownHunks(editor.state).filter((h) => h.mode === 'pending')).toHaveLength(0);
    expect(shell.querySelector('.pd-pill.on')).toBeNull();
    await Promise.resolve();
    showReview(editor, null);
    expect(shell.querySelector('.pd-bar.on')).toBeNull();
  });

  it('shows a hunk whose blocks you changed as stale, with only Reject, and steps between hunks from the bar', () => {
    const { editor, dom, shell, review } = mount(async () => ({ ok: true, step: null, stale: [] }));
    const typed = JSON.parse(BASE);
    typed.content[5] = para('Keep it very short.');
    editor.commands.setContent(typed, { emitUpdate: false });
    showReview(editor, review());
    expect(shownHunks(editor.state).map((h) => h.mode)).toEqual(['pending', 'pending', 'stale']);
    expect(dom.querySelector('.pd-stale')?.textContent).toContain('Changed since yoji Agent read it');
    const pill = pointAt(shell, dom, 2);
    expect(pill.classList.contains('on')).toBe(true);
    expect((pill.querySelector('.pd-icon.acc') as HTMLButtonElement).hidden).toBe(true);
    expect((pill.querySelector('.pd-icon.rej') as HTMLButtonElement).hidden).toBe(false);
    expect(shell.querySelector('.pd-stale-n')?.textContent).toBe('1 out of date');
    (shell.querySelectorAll('.pd-bar .pd-icon')[1] as HTMLButtonElement).click();
    expect(shell.querySelector('.pd-count')?.textContent).toBe('2 of 3');
    expect([...dom.querySelectorAll('.pd-current')].some((e) => e.matches('li.pd-add'))).toBe(true);
    shell.dispatchEvent(new MouseEvent('mouseleave'));
    dom.parentElement!.dispatchEvent(new MouseEvent('mouseleave'));
    expect(shell.querySelector('.pd-pill.on')?.getAttribute('data-hunk')).toBe('1');
    expect(shell.querySelector('.pd-rule')).toBeNull();
  });

  it('shows Reject and Accept only for the hunk you point at, with their shortcuts in the tooltips', () => {
    const { editor, dom, shell, review } = mount(async () => ({ ok: true, step: null, stale: [] }));
    showReview(editor, review());
    const pill = pointAt(shell, dom, 1);
    expect(shell.querySelectorAll('.pd-pill')).toHaveLength(1);
    expect(pill.classList.contains('on')).toBe(true);
    expect(pill.dataset.hunk).toBe('1');
    expect(dom.contains(pill)).toBe(false);
    expect([...pill.querySelectorAll('button')].map((b) => b.title)).toEqual(['Reject  N  ⌘⌫', 'Accept  Y  ⌘↵']);
    expect(shell.querySelector('.pd-rule')).toBeNull();
    dom.parentElement!.dispatchEvent(new MouseEvent('mouseleave'));
    expect(pill.classList.contains('on')).toBe(false);
  });

  it('accepts with Y or ⌘↵, rejects with N or ⌘⌫ and steps with J and K, but leaves those keys to the page while you type', () => {
    const decide = vi.fn(async () => ({ ok: true, step: null, stale: [] }));
    const { editor, dom, shell, review } = mount(decide);
    showReview(editor, review());
    press(document.body, 'j');
    expect(shell.querySelector('.pd-count')?.textContent).toBe('2 of 3');
    expect(shell.querySelector('.pd-pill.on')?.getAttribute('data-hunk')).toBe('1');
    expect(shell.querySelector('.pd-rule')).toBeNull();
    press(document.body, 'k');
    expect(shell.querySelector('.pd-count')?.textContent).toBe('1 of 3');
    press(dom, 'y');
    press(dom, 'Enter', { metaKey: true });
    press(dom, 'n');
    expect(decide).not.toHaveBeenCalled();
    press(document.body, 'y');
    expect(decide).toHaveBeenLastCalledWith(expect.anything(), 'accept', [0]);
    press(document.body, 'Enter', { metaKey: true });
    expect(decide).toHaveBeenLastCalledWith(expect.anything(), 'accept', [1]);
    press(document.body, 'Backspace', { metaKey: true });
    expect(decide).toHaveBeenLastCalledWith(expect.anything(), 'reject', [2]);
    expect(decide).toHaveBeenCalledTimes(3);
  });

  it('reads the blocks the agent wrote the same as the editor holds them, so they never look changed', () => {
    const blocks = markdownToBlocks('## Risks\n\n- **Rain** on [Monday](https://yoji.sh)\n- [ ] Book the room\n\n1. First\n2. Second\n\n> Keep it calm.\n\n\x60\x60\x60\ncode\n\x60\x60\x60');
    const { editor } = mount(async () => ({ ok: true, step: null, stale: [] }));
    editor.commands.setContent({ type: 'doc', content: blocks }, { emitUpdate: false });
    const held = editor.getJSON().content ?? [];
    expect(held.slice(0, blocks.length).map((b) => blockKey(b as never))).toEqual(blocks.map(blockKey));
    expect(held.slice(blocks.length)).toEqual([{ type: 'paragraph' }]);
  });
});
