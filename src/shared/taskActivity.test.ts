import { describe, expect, it } from 'vitest';
import { t } from './i18n';
import { activityAgo, activityTimeline, eventPhrase, foldRuns, mergeChange, taskChanges, type ActivityComment, type ActivityEvent, type TaskSnapshot } from './taskActivity';

const task: TaskSnapshot = { status: 'todo', priority: 0, title: 'Pricing FAQ', notes: '', tags: [], checklist: [], link: '' };
const comment = (id: string, at: number, text = id): ActivityComment => ({ id, at, text, files: [] });
const ev = (kind: ActivityEvent['kind'], at: number, extra: Partial<ActivityEvent> = {}): ActivityEvent => ({ kind, at, actor: 'you', ...extra });

describe('the Activity timeline', () => {
  it('interleaves changes and comments by time, with the creation first and a change before a comment at the same moment', () => {
    const items = activityTimeline([ev('status', 300, { from: 'todo', to: 'done' }), ev('created', 100), ev('priority', 200, { to: '1' })], [comment('b', 300), comment('a', 150)], { createdAt: 100, status: 'done', completedAt: 300 });
    expect(items.map((x) => (x.type === 'event' ? x.event.kind : `comment ${x.comment.id}`))).toEqual(['created', 'comment a', 'priority', 'status', 'comment b']);
  });

  it('shows an older task as created (without saying who) and completed from what the task itself records, and nothing it can’t prove', () => {
    const items = activityTimeline([], [comment('a', 500)], { createdAt: 100, status: 'done', completedAt: 400 });
    expect(items.map((x) => (x.type === 'event' ? x.event : x.comment.id))).toEqual([
      { kind: 'created', at: 100, derived: true },
      { kind: 'status', to: 'done', at: 400, derived: true },
      'a',
    ]);
    expect(activityTimeline([], [], { createdAt: 100, status: 'todo' }).map((x) => x.type === 'event' && x.event.kind)).toEqual(['created']);
  });

  it('credits yoji with an older launch task it closed, and doesn’t repeat a completion that was recorded', () => {
    const closed = activityTimeline([], [], { createdAt: 100, status: 'done', completedAt: 900, autoClosed: { at: 900 } });
    expect(closed.at(-1)).toMatchObject({ event: { kind: 'status', to: 'done', actor: 'yoji', derived: true } });
    const recorded = activityTimeline([ev('created', 100), ev('status', 900, { from: 'todo', to: 'done' })], [], { createdAt: 100, status: 'done', completedAt: 900 });
    expect(recorded).toHaveLength(2);
  });

  it('puts replies in their thread, oldest first, under the comment they answer, and lets one whose comment is gone stand alone', () => {
    const items = activityTimeline([ev('created', 0)], [comment('a', 100), { ...comment('r2', 300), parent: 'a' }, { ...comment('r1', 200), parent: 'a' }, comment('b', 250), { ...comment('lost', 400), parent: 'gone' }], { createdAt: 0, status: 'todo' });
    expect(items.map((x) => (x.type === 'comment' ? `${x.comment.id}[${x.replies.map((r) => r.id).join(',')}]` : x.event.kind))).toEqual(['created', 'a[r1,r2]', 'b[]', 'lost[]']);
  });

  it('folds the middle of a long run of changes, keeps short runs and comments whole, and opens on request', () => {
    const events = Array.from({ length: 9 }, (_, i) => ev(i ? 'notes' : 'created', i * 10));
    const items = activityTimeline(events, [comment('c', 1000), comment('d', 1001)], { createdAt: 0, status: 'todo' });
    const folded = foldRuns(items, false);
    expect(folded.map((x) => x.type)).toEqual(['event', 'event', 'fold', 'event', 'event', 'comment', 'comment']);
    expect(folded[2]!.type === 'fold' && folded[2]!.events).toHaveLength(5);
    expect(foldRuns(items, true)).toHaveLength(11);
    expect(foldRuns(items.slice(0, 6), false)).toHaveLength(6);
  });
});

describe('what a write changed', () => {
  it('compares the shown date (a session’s day, else the day, else the due date), the owner by id and the project', () => {
    expect(taskChanges({ ...task, due: '2026-12-12' }, { ...task, due: '2026-12-12', when: '2026-12-10' })).toEqual([{ kind: 'due', from: '2026-12-12', to: '2026-12-10' }]);
    expect(taskChanges({ ...task, owner: { id: 'U1', name: 'Mara' } }, { ...task, owner: { id: 'U1', name: 'Mara Quinn' } })).toEqual([]);
    expect(taskChanges({ ...task, project: 'p1' }, { ...task })).toEqual([{ kind: 'project', from: 'p1' }]);
    expect(taskChanges(null, task)).toEqual([{ kind: 'created' }]);
    expect(taskChanges(task, null)).toEqual([]);
  });

  it('matches subtasks by text, so reordering is no change', () => {
    const a = { text: 'A', done: false }, b = { text: 'B', done: true };
    expect(taskChanges({ ...task, checklist: [a, b] }, { ...task, checklist: [b, a] })).toEqual([]);
    expect(taskChanges({ ...task, checklist: [a, b] }, { ...task, checklist: [b, { text: 'C', done: false }, a] })).toEqual([{ kind: 'subtaskAdded', added: ['C'] }]);
  });

  it('folds a change into a recent entry of the same kind by the same actor, and nets labels out', () => {
    const prev = ev('status', 0, { from: 'todo', to: 'progress' });
    expect(mergeChange(prev, { kind: 'status', from: 'progress', to: 'done', at: 1000, actor: 'you' })).toEqual({ kind: 'status', from: 'todo', to: 'done', at: 1000, actor: 'you' });
    expect(mergeChange(prev, { kind: 'status', from: 'progress', to: 'todo', at: 1000, actor: 'you' })).toBeNull();
    expect(mergeChange(prev, { kind: 'status', from: 'progress', to: 'done', at: 1000, actor: 'agent' })).toBe('separate');
    expect(mergeChange(prev, { kind: 'status', from: 'progress', to: 'done', at: 6 * 60_000, actor: 'you' })).toBe('separate');
    expect(mergeChange(ev('labels', 0, { added: ['web'] }), { kind: 'labels', removed: ['web'], at: 10, actor: 'you' })).toBeNull();
  });
});

describe('how an entry reads', () => {
  it('says what changed in one sentence with who left for the app to draw', () => {
    const name = (id: string) => (id === 'p1' ? 'Website' : undefined);
    expect(eventPhrase(ev('due', 0, { from: '2026-12-10', to: '2026-12-12' }), t, name).key).toBe('tasks.activity.due');
    expect(t('tasks.activity.due')).toBe('{who} changed the due date to {to}');
    expect(eventPhrase(ev('project', 0, { from: 'p1', to: 'p2' }), t, name)).toEqual({ key: 'tasks.activity.project', vars: { from: 'Website', to: 'a deleted project' } });
    expect(eventPhrase({ kind: 'created', at: 0, derived: true }, t, name).key).toBe('tasks.activity.createdBare');
    expect(eventPhrase(ev('status', 0, { actor: 'yoji', to: 'done' }), t, name).key).toBe('tasks.activity.autoClosed');
    expect(t('tasks.activity.subtaskAdded', { count: 2, items: 'A, B' })).toBe('{who} added 2 subtasks: A, B');
  });

  it('says how long ago in the timeline’s steps', () => {
    const now = Date.parse('2026-12-10T12:00:00Z'), day = 86_400_000;
    expect(activityAgo(now - 10_000, now, t)).toBe('just now');
    expect(activityAgo(now - 5 * 60_000, now, t)).toBe('5m ago');
    expect(activityAgo(now - 3 * 3_600_000, now, t)).toBe('3h ago');
    expect(activityAgo(now - 2 * day, now, t)).toBe('2d ago');
    expect(activityAgo(now - 15 * day, now, t)).toBe('2w ago');
    expect(activityAgo(now - 150 * day, now, t)).toBe('5mo ago');
    expect(activityAgo(now - 800 * day, now, t)).toBe('2y ago');
  });
});
