import { describe, expect, it } from 'vitest';
import type { ChangeLine } from './agent';
import { cardBrief, cardSummary, cardTitle, FOLD_LINES, groupLines, reviewFace, toggleSkip, type AgentCard } from './agentClient';
import { MARK_PETALS } from './agentMark';

const lines: ChangeLine[] = [
  { key: '0', label: 'YJ-1', task: 't1', text: 'Pricing hero layout' },
  { key: '0.0', plus: true, sub: true, text: 'Brief and talking points', when: 'Mon, Nov 2' },
  { key: '0.1', plus: true, sub: true, text: 'Teaser post', when: 'Sat, Nov 7' },
  { key: '1', label: 'YJ-1', task: 't1', text: 'Date', from: 'None', to: 'Thu, Nov 12' },
  { key: '2', label: 'YJ-1', task: 't1', text: 'Labels', from: 'None', to: 'launch' },
  { key: '3', label: 'YJ-2', task: 't2', text: 'Date', from: 'None', to: 'Wed, Nov 4' },
  { key: '4', plus: true, text: 'Book the launch review with Theo', when: 'Tue, Nov 10' },
];
const card = { id: 'c', kind: 'edit', state: 'proposed', lines } as unknown as AgentCard;

describe('groupLines', () => {
  it('puts every change under the task it touches', () => {
    const g = groupLines(lines);
    expect(g.map((x) => [x.label ?? (x.plus ? 'new' : ''), x.keys])).toEqual([
      ['YJ-1', ['0', '1', '2']],
      ['YJ-2', ['3']],
      ['new', ['4']],
    ]);
    expect(g[0]!.title).toBe('Pricing hero layout');
    expect(g[0]!.rows.map((r) => r.text)).toEqual(['Brief and talking points', 'Teaser post', 'Date', 'Labels']);
    expect(g[1]!.rows.map((r) => r.text)).toEqual(['Date']);
  });

  it('starts a field-only change as its own group with the row inside', () => {
    const g = groupLines([{ key: '0', label: 'YJ-3', task: 't3', text: 'Priority', from: 'None', to: 'p2' }]);
    expect(g).toHaveLength(1);
    expect(g[0]!.title).toBeUndefined();
    expect(g[0]!.rows).toHaveLength(1);
  });
});

describe('cardSummary', () => {
  it('counts documents, not tasks, on a proposal to make a document or folder', () => {
    const card = { id: 'c', kind: 'edit', state: 'proposed', lines: [{ key: '0', plus: true, inDocs: true, text: 'Q3 field notes' }, { key: '1', plus: true, inDocs: true, text: 'Folder Field notes' }] } as unknown as AgentCard;
    expect(cardSummary(card, [])).toBe('2 documents');
  });
});

describe('cardTitle', () => {
  const time = [{ key: '0', label: 'YJ-118', task: 't1', text: 'Time', from: 'Tue, Dec 1', to: 'Tue, Dec 1 · 1pm' }];
  const of = (state: string, more: object = {}) => cardTitle({ id: 'c', kind: 'edit', state, lines: time, ...more } as unknown as AgentCard);

  it('says Changed for a change the agent made straight away, and Proposed while it waits for Apply', () => {
    expect(of('applied')).toBe('Changed');
    expect(of('proposed')).toBe('Proposed');
  });

  it('says Applied once you pressed Apply, so a reply written while it waited still reads true', () => {
    expect(of('applied', { appliedAt: 1 })).toBe('Applied');
    expect(of('undone', { appliedAt: 1 })).toBe('Undone');
  });
});

describe('cardBrief', () => {
  it('summarizes the card in one line', () => {
    expect(cardBrief(card)).toBe('3 tasks · 2 subtasks · 5 dates');
  });

  it('counts only what is still ticked', () => {
    expect(cardBrief(card, toggleSkip([], '0', lines))).toBe('3 tasks · 3 dates');
    expect(cardBrief(card, lines.map((l) => l.key))).toBe('Nothing selected');
  });
});

describe('folding', () => {
  it('folds cards longer than the limit and leaves short ones open', () => {
    expect(lines.length > FOLD_LINES).toBe(true);
    expect(lines.slice(0, 3).length > FOLD_LINES).toBe(false);
  });
});

describe('the mark', () => {
  it('is the icon\'s blossom: five petals inside the 16×16 box, glowing in turn', () => {
    expect(MARK_PETALS).toHaveLength(5);
    const coords = MARK_PETALS.flatMap((p) => p.d.match(/-?\d+(\.\d+)?/g)!.map(Number));
    expect(coords.every((n) => n >= 0 && n <= 16)).toBe(true);
    expect(new Set(MARK_PETALS.map((p) => p.phase)).size).toBe(5);
  });
});

describe('a proposal reviewed in the document, as its chat card', () => {
  const review = [{ doc: 'd1', title: 'Launch plan', hunks: 4 }];
  const face = (state: AgentCard['state'], decided: { hunk: string; state: 'accepted' | 'rejected'; step: string }[] = []) => reviewFace({ state, review, decided });
  it('counts the edits and says where the review stands', () => {
    expect(face('proposed')).toEqual({ title: '4 edits to Launch plan', status: 'Waiting for review', state: 'waiting', doc: 'd1' });
    expect(face('proposed', [{ hunk: 'd1:0', state: 'rejected', step: 's1' }])).toMatchObject({ status: '1 of 4 rejected', state: 'waiting' });
    expect(face('proposed', [{ hunk: 'd1:0', state: 'rejected', step: 's1' }, { hunk: 'd1:1', state: 'accepted', step: 's2' }])).toMatchObject({ status: '1 of 4 applied', state: 'partly' });
    const all = ['0', '1', '2', '3'].map((n) => ({ hunk: 'd1:' + n, state: 'accepted' as const, step: 's' }));
    expect(face('applied', all)).toMatchObject({ status: 'Applied', state: 'applied' });
    expect(face('applied', [...all.slice(0, 3), { hunk: 'd1:3', state: 'rejected', step: 's' }])).toMatchObject({ status: '3 applied, 1 rejected', state: 'partly' });
    expect(face('discarded', all.map((d) => ({ ...d, state: 'rejected' as const })))).toMatchObject({ status: 'Rejected', state: 'rejected' });
    expect(reviewFace({ state: 'proposed', review: [...review, { doc: 'd2', title: 'Notes', hunks: 1 }], decided: [] }).title).toBe('5 edits to 2 documents');
  });
});
