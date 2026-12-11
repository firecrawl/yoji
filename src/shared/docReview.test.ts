import { describe, expect, it } from 'vitest';
import { alignBlocks, applyHunks, blockKey, buildHunks, inlineText, LEAF, proposedContent, staleHunks, wordDiff, wordSwap } from './docReview';

const text = (t: string, marks?: { type: string; attrs?: Record<string, unknown> }[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const para = (t: string) => ({ type: 'paragraph', content: [text(t)] });
const head = (t: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const item = (t: string) => ({ type: 'listItem', content: [para(t)] });
const bullets = (...items: string[]) => ({ type: 'bulletList', content: items.map(item) });
const doc = (...blocks: object[]) => JSON.stringify({ type: 'doc', content: blocks });
const blocks = (content: string) => JSON.parse(content).content;

const BASE = doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Timeline'), para('Teaser Friday, film Monday.'), head('Owners'), bullets('Odette writes', 'Bram cuts', 'Ines books the room'), head('Notes'), para('Keep it short.'));

describe('proposal hunks', () => {
  it('makes one hunk per run of changed blocks, with a word diff inside a rewritten paragraph', () => {
    const next = doc(head('Launch plan', 1), para('Ship the teaser on Thursday morning.'), head('Timeline'), para('Teaser Friday, film Monday.'), head('Owners'), bullets('Odette writes', 'Bram cuts', 'Ines books the room'), head('Notes'), para('Keep it short and calm.'));
    const hunks = buildHunks(BASE, next);
    expect(hunks.map((h) => [h.id, h.from, h.to, h.remove.length, h.add.length])).toEqual([[0, 1, 2, 1, 1], [1, 7, 8, 1, 1]]);
    expect(alignBlocks(hunks[0]!.remove, hunks[0]!.add)).toEqual([{ kind: 'edit', a: 0, b: 0 }]);
    expect(wordDiff('Ship the teaser on Friday.', 'Ship the teaser on Thursday morning.')).toEqual([{ kind: 'same', text: 'Ship the teaser on ' }, { kind: 'del', text: 'Friday' }, { kind: 'add', text: 'Thursday morning' }, { kind: 'same', text: '.' }]);
  });

  it('marks a change inside the line only when it swaps one word or number, and shows anything more as whole blocks', () => {
    expect(wordSwap(wordDiff('Ship the teaser on Friday.', 'Ship the teaser on Thursday.'))).toBe(true);
    expect(wordSwap(wordDiff('Reach 2,000 sign-ups.', 'Reach 2,500 sign-ups.'))).toBe(true);
    expect(wordSwap(wordDiff('Ship the teaser on Friday.', 'Ship the teaser on Thursday morning.'))).toBe(false);
    expect(wordSwap(wordDiff('This is the single page everyone works from.', 'This is the one page the whole studio works from.'))).toBe(false);
    expect(wordSwap(wordDiff('Ship on the same day.', 'Ship on launch day.'))).toBe(false);
    expect(wordSwap(wordDiff('Captions burned in', 'Captions burned in, sound mixed'))).toBe(false);
    expect(wordSwap(wordDiff('Same text.', 'Same text.'))).toBe(false);
  });

  it('shows a list change item by item inside one hunk for the list', () => {
    const next = doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Timeline'), para('Teaser Friday, film Monday.'), head('Owners'), bullets('Odette writes the script', 'Ines books the room', 'Wren grades'), head('Notes'), para('Keep it short.'));
    const [h, ...rest] = buildHunks(BASE, next);
    expect(rest).toEqual([]);
    expect([h!.from, h!.to]).toEqual([5, 6]);
    expect(alignBlocks(h!.remove, h!.add)).toEqual([{ kind: 'edit', a: 0, b: 0 }]);
    const items = alignBlocks(h!.remove[0]!.content!, h!.add[0]!.content!);
    expect(items).toEqual([{ kind: 'edit', a: 0, b: 0 }, { kind: 'del', a: 1 }, { kind: 'same', a: 2, b: 1 }, { kind: 'add', b: 2 }]);
  });

  it('edits a heading in place, and shows a heading that changes level as taken out and put in', () => {
    const renamed = buildHunks(BASE, doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Timeline and dates'), para('Teaser Friday, film Monday.'), head('Owners'), bullets('Odette writes', 'Bram cuts', 'Ines books the room'), head('Notes'), para('Keep it short.')));
    expect(alignBlocks(renamed[0]!.remove, renamed[0]!.add)).toEqual([{ kind: 'edit', a: 0, b: 0 }]);
    const level = buildHunks(BASE, doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Timeline', 3), para('Teaser Friday, film Monday.'), head('Owners'), bullets('Odette writes', 'Bram cuts', 'Ines books the room'), head('Notes'), para('Keep it short.')));
    expect(alignBlocks(level[0]!.remove, level[0]!.add)).toEqual([{ kind: 'del', a: 0 }, { kind: 'add', b: 0 }]);
  });

  it('makes block additions and removals their own hunks', () => {
    const next = doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Risks'), para('Rain on Monday.'), head('Timeline'), para('Teaser Friday, film Monday.'), head('Owners'), bullets('Odette writes', 'Bram cuts', 'Ines books the room'));
    const hunks = buildHunks(BASE, next);
    expect(hunks.map((h) => ({ from: h.from, to: h.to, add: h.add.map(inlineText) }))).toEqual([{ from: 2, to: 2, add: ['Risks', 'Rain on Monday.'] }, { from: 6, to: 8, add: [] }]);
  });

  it('reads blocks the same whatever filled in their defaults, and counts an inline chip as one character', () => {
    const agent = { type: 'paragraph', content: [text('See '), text('the brief', [{ type: 'link', attrs: { href: 'https://yoji.sh' } }])] };
    const editor = { type: 'paragraph', attrs: { textAlign: null }, content: [text('See '), text('the ', [{ type: 'link', attrs: { href: 'https://yoji.sh', target: '_blank', rel: 'noopener', class: null } }]), text('brief', [{ type: 'link', attrs: { href: 'https://yoji.sh', target: '_blank', rel: 'noopener', class: null } }])] };
    expect(blockKey(agent)).toBe(blockKey(editor));
    expect(blockKey({ type: 'orderedList', content: [item('a')] })).toBe(blockKey({ type: 'orderedList', attrs: { start: 1, type: null }, content: [item('a')] }));
    expect(inlineText({ type: 'paragraph', content: [text('Ask '), { type: 'taskMention', attrs: { taskId: 't1' } }, text(' now')] })).toBe('Ask ' + LEAF + ' now');
  });
});

describe('accepting and rejecting hunks', () => {
  const NEXT = doc(head('Launch plan', 1), para('Ship the teaser on Thursday.'), head('Timeline'), para('Teaser Friday, film Monday.'), head('Risks'), para('Rain.'), head('Owners'), bullets('Odette writes', 'Bram cuts', 'Ines books the room'), head('Notes'));
  const hunks = buildHunks(BASE, NEXT);

  it('applies one hunk at a time, and all of them together make the proposal', () => {
    expect(hunks).toHaveLength(3);
    const one = applyHunks(BASE, BASE, [hunks[1]!]);
    expect(one.applied).toEqual([1]);
    expect(blocks(one.content).map(inlineText)).toEqual(['Launch plan', 'Ship the teaser on Friday.', 'Timeline', 'Teaser Friday, film Monday.', 'Risks', 'Rain.', 'Owners', 'Odette writesBram cutsInes books the room', 'Notes', 'Keep it short.']);
    const rest = applyHunks(BASE, one.content, [hunks[0]!, hunks[2]!]);
    expect(rest.applied).toEqual([0, 2]);
    expect(blocks(rest.content).map(blockKey)).toEqual(blocks(NEXT).map(blockKey));
    expect(blocks(applyHunks(BASE, BASE, hunks).content).map(blockKey)).toEqual(blocks(NEXT).map(blockKey));
  });

  it('leaves a rejected hunk out: accepting the others keeps its blocks as they were', () => {
    const out = applyHunks(BASE, BASE, [hunks[0]!, hunks[1]!]);
    expect(blocks(out.content).map(inlineText).slice(-2)).toEqual(['Notes', 'Keep it short.']);
  });

  it('keeps your edits elsewhere and marks a hunk stale when you changed its blocks after the agent read them', () => {
    const yours = doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Timeline'), para('Teaser Friday, film Monday, edit Tuesday.'), head('Owners'), bullets('Odette writes', 'Bram cuts', 'Ines books the room'), head('Notes'), para('Keep it very short.'));
    expect(staleHunks(BASE, yours, hunks)).toEqual([2]);
    const out = applyHunks(BASE, yours, hunks);
    expect(out.applied).toEqual([0, 1]);
    expect(out.stale).toEqual([2]);
    expect(blocks(out.content).map(inlineText)).toEqual(['Launch plan', 'Ship the teaser on Thursday.', 'Timeline', 'Teaser Friday, film Monday, edit Tuesday.', 'Risks', 'Rain.', 'Owners', 'Odette writesBram cutsInes books the room', 'Notes', 'Keep it very short.']);
  });

  it('places an insertion by the block before it, or the one after it when that one is gone', () => {
    const moved = doc(head('Launch plan', 1), para('Ship the teaser on Friday.'), head('Timeline'), para('Teaser Friday, film Monday, edit Tuesday.'), head('Owners'), bullets('Odette writes', 'Bram cuts', 'Ines books the room'), head('Notes'), para('Keep it short.'));
    const out = applyHunks(BASE, moved, [hunks[1]!]);
    expect(blocks(out.content).map(inlineText).slice(3, 7)).toEqual(['Teaser Friday, film Monday, edit Tuesday.', 'Risks', 'Rain.', 'Owners']);
  });
});

describe('the proposed version', () => {
  it('makes each edit on the version the agent read and merges them, as Apply does', () => {
    const out = proposedContent(BASE, [{ action: 'replaceBlocks', block: 1, markdown: 'Ship the teaser on Thursday.' }, { action: 'insertAfter', heading: 'Timeline', markdown: '## Risks\n\nRain.' }]);
    expect(blocks(out).map(inlineText).slice(0, 6)).toEqual(['Launch plan', 'Ship the teaser on Thursday.', 'Timeline', 'Teaser Friday, film Monday.', 'Risks', 'Rain.']);
    expect(buildHunks(BASE, out)).toHaveLength(2);
  });
});
