import { describe, expect, it } from 'vitest';
import { alreadyIn, contextRefs, dropQuery, fromMentionIds, fuzzyScore, insertMention, LABEL_MAX, mentionAt, mentionChips, mentionDeleted, mentionLabel, mentionMatches, mentionQuery, padMentions, paddedAt, pickerKey, pickOrder, plainMentions, sentMentionRuns, unpadMentions, unpaddedAt, withMentionIds, PAD_END, PAD_START, type Mention, type PickDoc, type PickTask } from './agentMentions';
import { userTurn, type World } from './agent';

const task = (num: number, title: string, o: Partial<PickTask> = {}): PickTask => ({ id: 't' + num, num, title, status: 'todo', updatedAt: num, ...o });
const docOf = (id: string, title: string, updatedAt = 1): PickDoc => ({ id, title, updatedAt });
const none = () => false;
const TASKS = [task(1, 'Paint the rowboat'), task(2, 'Order rope', { updatedAt: 50 }), task(3, 'Harbor permit', { status: 'done', updatedAt: 90 }), task(4, 'Plan the regatta', { updatedAt: 20 })];
const DOCS = [docOf('d1', 'Harbor plan', 5), docOf('d2', 'Field notes', 30), docOf('d3', 'Regatta rules', 10)];

describe('the @ being typed', () => {
  it('opens at the start or after a space, keeps spaces in the query, and closes when the @ goes or after two spaces', () => {
    expect(mentionQuery('@', 1)).toEqual({ start: 0, q: '' });
    expect(mentionQuery('ask @harb', 9)).toEqual({ start: 4, q: 'harb' });
    expect(mentionQuery('ask (@harbor pl', 15)).toEqual({ start: 5, q: 'harbor pl' });
    expect(mentionQuery('mail me@host', 12)).toBeNull();
    expect(mentionQuery('ask harb', 8)).toBeNull();
    expect(mentionQuery('ask @harbor  ', 13)).toBeNull();
    expect(mentionQuery('ask @ x', 7)).toBeNull();
  });
  it('isn\'t opened by a chip already in the text', () => {
    const plan: Mention = { kind: 'doc', id: 'd1', label: 'Harbor plan' };
    expect(mentionQuery('see @Harbor plan', 16, [plan])).toBeNull();
    expect(mentionQuery('see @Harbor plan and', 20, [plan])).toBeNull();
    expect(mentionQuery('see @Harbor plan', 16)).toEqual({ start: 4, q: 'Harbor plan' });
  });
});

describe('the picker keys', () => {
  const k = (key: string, o: object = {}) => ({ key, ...o });
  it('moves with the arrows and Ctrl-N/P, wrapping both ways', () => {
    expect(pickerKey(k('ArrowDown'), 0, 3)).toEqual({ kind: 'move', at: 1 });
    expect(pickerKey(k('ArrowDown'), 2, 3)).toEqual({ kind: 'move', at: 0 });
    expect(pickerKey(k('ArrowUp'), 0, 3)).toEqual({ kind: 'move', at: 2 });
    expect(pickerKey(k('n', { ctrlKey: true }), 1, 3)).toEqual({ kind: 'move', at: 2 });
    expect(pickerKey(k('p', { ctrlKey: true }), 1, 3)).toEqual({ kind: 'move', at: 0 });
  });
  it('takes the highlighted row with Enter or Tab, and closes on Esc', () => {
    expect(pickerKey(k('Enter'), 1, 3)).toEqual({ kind: 'take', at: 1 });
    expect(pickerKey(k('Tab'), 2, 3)).toEqual({ kind: 'take', at: 2 });
    expect(pickerKey(k('Enter'), 7, 3)).toEqual({ kind: 'take', at: 2 });
    expect(pickerKey(k('Escape'), 0, 3)).toEqual({ kind: 'close' });
    expect(pickerKey(k('Escape'), 0, 0)).toEqual({ kind: 'close' });
  });
  it('leaves typing, Shift-Enter, Cmd keys, an IME and an empty list to the composer', () => {
    expect(pickerKey(k('a'), 0, 3)).toBeNull();
    expect(pickerKey(k('ArrowLeft'), 0, 3)).toBeNull();
    expect(pickerKey(k('Enter', { shiftKey: true }), 0, 3)).toBeNull();
    expect(pickerKey(k('Tab', { shiftKey: true }), 0, 3)).toBeNull();
    expect(pickerKey(k('ArrowDown', { metaKey: true }), 0, 3)).toBeNull();
    expect(pickerKey(k('Enter', { isComposing: true }), 0, 3)).toBeNull();
    expect(pickerKey(k('Enter'), 0, 0)).toBeNull();
    expect(pickerKey(k('ArrowDown'), 0, 0)).toBeNull();
  });
});

describe('what the picker lists', () => {
  it('shows open tasks and documents newest first with nothing typed, at most 4 of each', () => {
    const g = mentionMatches({ tasks: TASKS, docs: DOCS }, '', none);
    expect(g.tasks.map((x) => x.sub)).toEqual(['YJ-2', 'YJ-4', 'YJ-1']);
    expect(g.docs.map((x) => x.title)).toEqual(['Field notes', 'Regatta rules', 'Harbor plan']);
    expect(pickOrder(g).map((x) => x.id)).toEqual(['t2', 't4', 't1', 'd2', 'd3', 'd1']);
  });
  it('ranks a title start above a word start above letters in order, and puts finished tasks after open ones', () => {
    expect(fuzzyScore('har', 'Harbor plan')).toBeGreaterThan(fuzzyScore('pla', 'Harbor plan'));
    expect(fuzzyScore('pla', 'Harbor plan')).toBeGreaterThan(fuzzyScore('arb', 'Harbor plan'));
    expect(fuzzyScore('arb', 'Harbor plan')).toBeGreaterThan(fuzzyScore('hpl', 'Harbor plan'));
    expect(fuzzyScore('hpl', 'Harbor plan')).toBeGreaterThan(0);
    expect(fuzzyScore('xyz', 'Harbor plan')).toBe(-1);
    const g = mentionMatches({ tasks: TASKS, docs: DOCS }, 'reg', none);
    expect(g.tasks.map((x) => x.id)).toEqual(['t4']);
    expect(g.docs.map((x) => x.id)).toEqual(['d3']);
    const h = mentionMatches({ tasks: [...TASKS, task(5, 'Harbor lights')], docs: DOCS }, 'harbor', none);
    expect(h.tasks.map((x) => x.id)).toEqual(['t5', 't3']);
  });
  it('needs every word, ignores accents, and puts a YJ-n or its number first', () => {
    expect(mentionMatches({ tasks: TASKS, docs: DOCS }, 'paint boat', none).tasks.map((x) => x.id)).toEqual(['t1']);
    expect(mentionMatches({ tasks: [task(9, 'Café menu')], docs: [] }, 'cafe', none).tasks).toHaveLength(1);
    expect(mentionMatches({ tasks: TASKS, docs: DOCS }, 'yj-4', none).tasks[0]!.id).toBe('t4');
    expect(mentionMatches({ tasks: TASKS, docs: DOCS }, '2', none).tasks[0]!.id).toBe('t2');
  });
  it('marks what the message already has', () => {
    const g = mentionMatches({ tasks: TASKS, docs: DOCS }, 'harbor', (m) => m.kind === 'doc' && m.id === 'd1');
    expect(g.docs[0]).toMatchObject({ id: 'd1', added: true });
  });
});

describe('chips in the text', () => {
  const plan: Mention = { kind: 'doc', id: 'd1', label: 'Harbor plan' };
  const paint: Mention = { kind: 'task', id: 't1', label: 'Paint the rowboat' };
  it('inserts the chip with a space for the @ typed, and Backspace takes it whole', () => {
    const r = insertMention('Read @harb', { start: 5 }, 10, plan, []);
    expect(r).toMatchObject({ text: 'Read @Harbor plan ', caret: 18, spaced: 18 });
    expect(insertMention('Read @harb then', { start: 5 }, 10, plan, []).text).toBe('Read @Harbor plan then');
    expect(mentionChips(r.text, [plan])).toEqual([{ start: 5, end: 17, mention: plan }]);
    expect(mentionAt(r.text, 17, [plan])).toEqual({ start: 5, end: 17 });
    expect(mentionAt(r.text, 18, [plan])).toBeNull();
    expect(mentionDeleted(r.text, 'Read @Harbor pla ', [plan])).toEqual({ text: 'Read  ', caret: 5 });
  });
  it('doesn\'t run into a longer word, and gives a second item with the same title its own label', () => {
    expect(mentionChips('see @Harbor planning', [plan])).toEqual([]);
    const other: Mention = { kind: 'task', id: 't8', label: 'Harbor plan' };
    expect(insertMention('@Harbor plan and @h', { start: 17 }, 19, other, [plan]).mention.label).toBe('Harbor plan (2)');
  });
  it('picking what is already there drops the @ typed and adds nothing', () => {
    expect(dropQuery('Read @Harbor plan and @harb', { start: 22 }, 27)).toEqual({ text: 'Read @Harbor plan and', caret: 21 });
    expect(dropQuery('Read @harb now', { start: 5 }, 10)).toEqual({ text: 'Read now', caret: 4 });
    expect(alreadyIn(plan, 'Read @Harbor plan', [plan], null)).toBe(true);
    expect(alreadyIn(plan, 'Read @Harbor', [plan], null)).toBe(false);
    expect(alreadyIn(plan, '', [], { kind: 'doc', label: 'Harbor plan', ids: ['d1'] })).toBe(true);
    expect(alreadyIn(paint, '', [], { kind: 'task', label: 'YJ-1 Paint the rowboat', ids: ['t1'] })).toBe(true);
    expect(alreadyIn(paint, '', [], { kind: 'tasks', label: '2 selected', ids: ['t1', 't2'] })).toBe(false);
  });
  it('sends each chip with its id, and Edit or Try again bring the same chips back', () => {
    const sent = withMentionIds('Compare @Harbor plan with @Paint the rowboat', [plan, paint]);
    expect(sent).toBe('Compare <@doc:d1|Harbor plan> with <@task:t1|Paint the rowboat>');
    expect(fromMentionIds(sent)).toEqual({ text: 'Compare @Harbor plan with @Paint the rowboat', picked: [plan, paint] });
    expect(withMentionIds(fromMentionIds(sent).text, fromMentionIds(sent).picked)).toBe(sent);
    expect(withMentionIds(sent, [plan, paint])).toBe(sent);
    expect(plainMentions(sent)).toBe('Compare @Harbor plan with @Paint the rowboat');
    expect(sentMentionRuns(sent)).toEqual([{ text: 'Compare ' }, { text: '@Harbor plan', mention: plan }, { text: ' with ' }, { text: '@Paint the rowboat', mention: paint }]);
  });
  it('cuts a long title with an ellipsis and keeps it on one line', () => {
    const long = mentionLabel('A very long document title about the harbor festival plans for next summer');
    expect([...long]).toHaveLength(LABEL_MAX);
    expect(long.endsWith('…')).toBe(true);
    expect(mentionLabel('  Line one\nline <two> | three ')).toBe('Line one line two three');
  });
});

describe('what goes to the agent', () => {
  it('lists the context chip first and each chip once', () => {
    const text = 'see <@doc:d1|Harbor plan>, <@task:t1|Paint the rowboat> and <@doc:d1|Harbor plan>';
    expect(contextRefs({ kind: 'doc', label: 'Harbor plan', ids: ['d1'] }, text)).toEqual([{ kind: 'doc', id: 'd1', label: 'Harbor plan' }, { kind: 'task', id: 't1', label: 'Paint the rowboat' }]);
    expect(contextRefs({ kind: 'task', label: 'YJ-2 Order rope', ids: ['t2'] }, text).map((m) => m.id)).toEqual(['t2', 'd1', 't1']);
    expect(contextRefs({ kind: 'project', label: 'Boats', ids: ['p1'] }, 'hi')).toEqual([]);
    expect(contextRefs(null, 'hi')).toEqual([]);
  });
  it('words the turn: the open document, what each @ is, what was read, then the words with plain @names', () => {
    const w = { me: 'Mara Quinn', tasks: [{ _id: 't1', num: 1, title: 'Paint the rowboat' }], projects: [], inbox: [] } as unknown as World;
    const turn = userTurn(w, 'Use <@task:t1|Paint the rowboat> here', { kind: 'doc', label: 'Harbor plan', ids: ['d1'] }, undefined, [
      { kind: 'doc', id: 'd1', label: 'Harbor plan', text: '[0] # Harbor plan' },
      { kind: 'task', id: 't1', label: 'Paint the rowboat', text: 'YJ-1 · Paint the rowboat' },
    ]);
    expect(turn.split('\n')).toEqual([
      '[Mara has the document "Harbor plan" [d1] open]',
      '[Mara named with @: @Paint the rowboat is task YJ-1 "Paint the rowboat"]',
      expect.stringContaining('[Mara sent these 2 with the message.'),
      '--- document "Harbor plan" ---',
      '[0] # Harbor plan',
      '--- task YJ-1 ---',
      'YJ-1 · Paint the rowboat',
      '--- end of what was sent ---',
      'Use @Paint the rowboat here',
    ]);
    expect(userTurn(w, 'plain words')).toBe('plain words');
  });
});

describe("the composer field's pads", () => {
  const rope: Mention = { kind: 'task', id: 't2', label: 'Order rope' }, notes: Mention = { kind: 'doc', id: 'd2', label: 'Field notes' };
  const picked = [rope, notes];
  const text = 'Compare @Order rope with (@Field notes) and @nothing ';
  const field = padMentions(text, picked);
  const P = PAD_START, Q = PAD_END;

  it('are a figure space before the @ and a three-per-em space after the words, and only chips get them', () => {
    expect([PAD_START, PAD_END]).toEqual(['\u2007', '\u2004']);
    expect(field).toBe(`Compare ${P}@Order rope${Q} with (${P}@Field notes${Q}) and @nothing `);
    expect(padMentions(field, picked)).toBe(field);
    expect(padMentions('word@Order rope', picked)).toBe('word@Order rope');
  });

  it('come off whole: the draft, the clipboard and what is sent are the text without them', () => {
    expect(unpadMentions(field)).toBe(text);
    expect(unpadMentions(`a${P}b${Q}c`)).toBe('abc');
  });

  it('send exactly what the same chips sent before', () => {
    expect(withMentionIds(field, picked)).toBe(withMentionIds(text, picked));
    expect(withMentionIds(field.trim(), picked)).toBe('Compare <@task:t2|Order rope> with (<@doc:d2|Field notes>) and @nothing');
    const lead = padMentions('@Order rope first ', picked).trim();
    expect(withMentionIds(lead, picked)).toBe(withMentionIds('@Order rope first', picked));
  });

  it('belong to their chip: its range takes them in, so Backspace, a deleted character and the runs take them too', () => {
    const chips = mentionChips(field, picked);
    expect(chips.map((c) => field.slice(c.start, c.end))).toEqual([`${P}@Order rope${Q}`, `${P}@Field notes${Q}`]);
    const end = chips[0]!.end;
    expect(mentionAt(field, end, picked)).toEqual({ start: chips[0]!.start, end });
    expect(mentionAt(field, chips[0]!.start, picked)).toBeNull();
    const gone = mentionDeleted(field, field.slice(0, end - 1) + field.slice(end), picked);
    expect(gone?.text).toBe('Compare  with (' + field.slice(chips[1]!.start));
  });

  it('never make a chip the plain text would not have, and a chip broken by typing loses them', () => {
    expect(mentionChips(`a${Q}${P}@Order rope${Q}`, picked)).toEqual([]);
    expect(mentionChips(`${P}@Order ropes${Q}`, picked)).toEqual([]);
    const typedIn = `Compare ${P}x@Order rope${Q} with`;
    expect(padMentions(unpadMentions(typedIn), picked)).toBe('Compare x@Order rope with');
  });

  it("don't count as a space before a typed @, and a chip's own @ never opens the picker", () => {
    expect(mentionQuery(field, field.indexOf('@') + 1, picked)).toBeNull();
    const after = `${P}@Order rope${Q}@pa`;
    expect(mentionQuery(after, after.length, picked)).toBeNull();
    expect(mentionQuery(field + '@pa', field.length + 3, picked)).toEqual({ start: field.length, q: 'pa' });
  });

  it("map a caret between the field and the text, a caret at a chip's edge staying outside its pads", () => {
    const chips = mentionChips(text, picked);
    expect(paddedAt(text, picked, chips[0]!.start)).toBe(chips[0]!.start);
    expect(paddedAt(text, picked, chips[0]!.start + 3)).toBe(chips[0]!.start + 4);
    expect(paddedAt(text, picked, chips[0]!.end)).toBe(chips[0]!.end + 2);
    expect(paddedAt(text, picked, text.length)).toBe(field.length);
    for (let i = 0; i <= text.length; i++) expect(unpaddedAt(field, paddedAt(text, picked, i))).toBe(i);
  });
});
