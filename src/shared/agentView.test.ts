import { describe, expect, it } from 'vitest';
import type { AgentCard, AgentMessage } from './agentClient';
import { answerKey, askKey, cardStep, followKeys, messageKeys, pendingReply, retryOf, spoken, stepRow, stepRows, suggestions, ticking, workView } from './agentView';
import { followArrived, followScrolled, startFollow } from './chatScroll';

const card = (over: Partial<AgentCard> = {}): AgentCard => ({ id: 'c1', kind: 'edit', state: 'applied', undoable: true, lines: [{ key: 'a', task: 't1', label: 'YJ-27', text: 'Date', from: 'Today', to: 'Fri Nov 6' }], ...over }) as AgentCard;
const reply = (over: Omit<Partial<AgentMessage>, '_id'> & { _id?: string } = {}): AgentMessage => ({ _id: 'r1', _creationTime: 0, chatId: 'c', role: 'assistant', text: '', status: 'working', steps: [], cards: [], createdAt: 1_000, ...over }) as AgentMessage;

describe('yoji Agent steps in plain words', () => {
  it('splits each read the server records into what it did and what came of it', () => {
    expect(stepRow('Found YJ-27, YJ-28 and 2 more')).toMatchObject({ icon: 'search', verb: 'Found', detail: 'YJ-27, YJ-28 and 2 more' });
    expect(stepRow('Searched tasks, no matches')).toMatchObject({ icon: 'search', verb: 'Searched tasks', detail: 'no matches', empty: true });
    expect(stepRow('Read YJ-27')).toMatchObject({ icon: 'read', verb: 'Read', detail: 'YJ-27' });
    expect(stepRow('Read 3 Inbox items')).toMatchObject({ icon: 'inbox', verb: 'Read the Inbox', detail: '3 items' });
    expect(stepRow('Read the Inbox, nothing matched')).toMatchObject({ icon: 'inbox', empty: true });
    expect(stepRow('Read Theo Park’s message')).toMatchObject({ icon: 'inbox', verb: 'Read Theo Park’s', detail: 'message' });
    expect(stepRow('Searched the docs for “launch checklist”')).toMatchObject({ icon: 'doc', verb: 'Searched the docs for', detail: '“launch checklist”' });
    expect(stepRow('Read skills/launch/SKILL.md')).toMatchObject({ icon: 'doc', verb: 'Read' });
    expect(stepRow('Read projects')).toMatchObject({ icon: 'read', verb: 'Read', detail: 'projects' });
  });

  it('never shows a raw tool name', () => {
    expect(stepRow('Ran listLabels')).toMatchObject({ verb: 'Read labels', detail: '' });
    expect(stepRow('Ran getItem')).toMatchObject({ icon: 'inbox', verb: 'Read an Inbox item' });
    expect(stepRow('Ran somethingNew').verb).toBe('Read');
  });

  it('words a card the way yoji words your own edits', () => {
    expect(cardStep(card())).toMatchObject({ icon: 'change', verb: 'Changed', detail: '1 task · 1 date' });
    expect(cardStep(card({ state: 'proposed' }))).toMatchObject({ icon: 'propose', verb: 'Proposed' });
    expect(cardStep(card({ lines: [{ key: 'a', text: 'Post about icons', plus: true }] }))).toMatchObject({ icon: 'create', verb: 'Created' });
    expect(cardStep(card({ kind: 'delete', state: 'proposed' }))).toMatchObject({ icon: 'delete', verb: 'Asked before deleting', detail: '1 task' });
    expect(cardStep(card({ kind: 'delete', state: 'proposed', lines: [{ key: 'a', doc: 'd1', label: 'Launch plan', text: 'Launch plan' }] }))).toMatchObject({ icon: 'delete', detail: '1 document' });
    expect(cardStep(card({ state: 'proposed', lines: [{ key: 'a', plus: true, inDocs: true, text: 'Q3 field notes' }] }))).toMatchObject({ icon: 'propose', verb: 'Proposed', detail: '1 document' });
    expect(cardStep(card({ kind: 'reply', state: 'drafted', lines: [], draft: { to: 'Theo Park', text: 'On it' } }))).toMatchObject({ icon: 'draft', verb: 'Drafted a reply', detail: 'to Theo Park' });
  });

  it('puts each card where it happened among the reads, and older cards last', () => {
    const m = { steps: ['Found YJ-27', 'Read YJ-27', 'Read projects'], cards: [card({ after: 1 }), card({ id: 'c2', state: 'proposed' })] };
    expect(stepRows(m).map((r) => r.verb)).toEqual(['Found', 'Changed', 'Read', 'Read', 'Proposed']);
  });
});

describe('yoji Agent work line states', () => {
  it('while working: every step, open, with the live Thinking row and no summary', () => {
    expect(workView(reply({ steps: ['Found YJ-27'] }))).toMatchObject({ running: true, summary: null, rows: [{ verb: 'Found' }] });
  });

  it('once answered: folds into how long it worked', () => {
    expect(workView(reply({ status: 'done', steps: ['Found YJ-27', 'Read YJ-27'], doneAt: 9_200 }))).toMatchObject({ running: false, summary: 'Worked for 8 seconds', stopped: false });
    expect(workView(reply({ status: 'done', steps: ['Found YJ-27'] })).summary).toBe('1 step');
    expect(workView(reply({ status: 'done', doneAt: 3_000 })).summary).toBeNull();
  });

  it('stopped: says so even with no steps', () => {
    expect(workView(reply({ status: 'done', stopped: true, doneAt: 5_000 }))).toMatchObject({ summary: 'Stopped after 4 seconds', stopped: true });
    expect(workView(reply({ status: 'done', stopped: true })).summary).toBe('Stopped');
  });

  it('a failed reply keeps its steps behind the summary', () => {
    expect(workView(reply({ status: 'error', steps: ['Searched tasks, no matches'], doneAt: 3_400 }))).toMatchObject({ summary: 'Worked for 2 seconds', rows: [{ empty: true }] });
  });

  it('says durations in words and ticks in short', () => {
    expect([spoken(400), spoken(1_000), spoken(59_400), spoken(72_000), spoken(120_000)]).toEqual(['1 second', '1 second', '59 seconds', '1 min 12 s', '2 min']);
    expect([ticking(0), ticking(4_900), ticking(72_000)]).toEqual(['0s', '4s', '1m 12s']);
  });
});

describe('yoji Agent scroll follow', () => {
  const user = (id: string) => ({ _id: id as AgentMessage['_id'], role: 'user' as const, status: 'done' as const });
  const asst = (id: string, status: 'working' | 'done' | 'error') => ({ _id: id as AgentMessage['_id'], role: 'assistant' as const, status });

  it('follows a reply as it works while you are at the bottom', () => {
    let f = startFollow();
    f = followArrived(f, followKeys([user('u1'), asst('r1', 'working')])).follow;
    const r = followArrived(f, followKeys([user('u1'), asst('r1', 'done')]));
    expect(r.toEnd).toBe(true);
  });

  it('leaves you where you are once you scroll up, and counts the answer once when it lands', () => {
    let f = followArrived(startFollow(), followKeys([user('u1'), asst('r1', 'working')])).follow;
    f = followScrolled(f, false);
    const stillWorking = followArrived(f, followKeys([user('u1'), asst('r1', 'working')]));
    expect(stillWorking).toMatchObject({ toEnd: false, follow: { unseen: 0 } });
    const answered = followArrived(stillWorking.follow, followKeys([user('u1'), asst('r1', 'done')]));
    expect(answered).toMatchObject({ toEnd: false, follow: { pinned: false, unseen: 1 } });
    expect(followArrived(answered.follow, followKeys([user('u1'), asst('r1', 'done')])).follow.unseen).toBe(1);
  });
});

describe('yoji Agent row keys from send to server copy', () => {
  const you = (over: Omit<Partial<AgentMessage>, '_id'> & { _id: string }) => reply({ role: 'user', status: 'done', ...over });
  it('keys your question and the reply under it by the requestId they were sent with', () => {
    const shown = [you({ _id: 'u1', requestId: 'q1' }), reply({ _id: 'r1', status: 'done' }), you({ _id: 'u2', requestId: 'q2' }), reply({ _id: 'r2' })];
    expect(messageKeys(shown)).toEqual([askKey('q1'), answerKey('q1'), askKey('q2'), answerKey('q2')]);
  });

  it('gives a question on its way the keys its server copy will have, so it never mounts twice', () => {
    const send = { id: 'q3', chat: null, at: 4_000, going: 4_100, sent: { chat: 'c9', at: 4_300 } };
    const landed = messageKeys([you({ _id: 'u3', requestId: 'q3' }), reply({ _id: 'r3', createdAt: 4_301 })]);
    expect([askKey(send.id), pendingReply(send)._id]).toEqual(landed);
    expect(pendingReply(send)).toMatchObject({ role: 'assistant', status: 'working', steps: [], cards: [], text: '', createdAt: 4_100, chatId: 'c9' });
  });

  it('falls back to message ids for messages sent without a requestId, and every key in a chat is its own', () => {
    const shown = [you({ _id: 'u1' }), reply({ _id: 'r1', status: 'done' }), you({ _id: 'u2', requestId: 'q2' }), reply({ _id: 'r2', status: 'done' }), reply({ _id: 'r3' })];
    const keys = messageKeys(shown);
    expect(keys).toEqual(['u1', 'r1', askKey('q2'), answerKey('q2'), 'r3']);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('yoji Agent retry and suggestions', () => {
  it('Try again asks the question the failed reply was answering, with its context', () => {
    const ctx = { kind: 'task' as const, label: 'YJ-27 Launch', ids: ['t1'] };
    const all = [reply({ _id: 'u1', role: 'user', text: 'move it', context: ctx, status: 'done' }), reply({ _id: 'r1', status: 'error' })];
    expect(retryOf(all, 'r1')).toEqual({ text: 'move it', context: ctx });
    expect(retryOf(all, 'u1')).toBeNull();
  });

  it('offers three or four asks drawn from what yoji can do, fitted to the context', () => {
    expect(suggestions(null).map((s) => s.text)).toEqual(['What’s due today?', 'Move what’s due today to tomorrow', 'Summarize my inbox', 'Which open tasks have no date?']);
    expect(suggestions({ kind: 'project', label: 'Orbit launch' })[0]!.text).toBe('What’s still open in Orbit launch?');
    for (const kind of ['task', 'tasks', 'project', 'item', 'inbox', 'view'] as const) expect(suggestions({ kind, label: 'x' }).length).toBeGreaterThanOrEqual(3);
  });

  it('gives every ask in a list its own icon, and only reads go at once', () => {
    for (const ctx of [null, ...(['task', 'tasks', 'project', 'item'] as const).map((kind) => ({ kind, label: 'x' }))]) {
      const icons = suggestions(ctx).map((s) => s.icon);
      expect(new Set(icons).size).toBe(icons.length);
    }
    expect(suggestions(null).map((s) => s.reads)).toEqual([true, false, true, true]);
  });
});
