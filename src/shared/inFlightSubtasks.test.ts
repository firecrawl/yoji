import { describe, expect, it } from 'vitest';
import type { Captain } from './captains';
import { flightGroups, keptOpen, shownSubtasks, SUBTASK_CAP, subtaskProgress, subtasksDue, subtasksOf, subtasksOpen, subtaskStatus, type CrewIssue, type FlightSubtask, type FlightThread, type RawSubagent } from './inFlight';

const cap: Captain = { id: 'cap1', name: 'Juniper', color: '#5AAB6B', avatar: { emoji: '⚙️' }, status: 'working', needsYou: false, crewNeedsYou: 0, crewCount: 2, unread: false, lastActivityAt: 0 };
const sub = (id: string, status: FlightSubtask['status']): FlightSubtask => ({ id, title: id, status, at: 1 });
const raw = (id: string, subagentPath: string, status: string, extra: Partial<RawSubagent> = {}): RawSubagent => ({ id, subagentPath, title: id, status, createdAt: '2026-12-03T18:00:00Z', ...extra });

describe('subtasks', () => {
  it('reads a thread’s own subagents in the order it made them, leaving out archived ones and their own subagents', () => {
    const items = [raw('s10', '10', 'working'), raw('s2', '2', 'done'), raw('s2.1', '2.1', 'working'), raw('s3', '3', 'failed', { archived: true }), raw('s1', '1', 'idle', { title: null }), raw('s4', '4', 'waiting', { title: '  Trailblazer ' })];
    expect(subtasksOf(items)).toEqual([
      { id: 's1', title: 'Subagent 1', status: 'queued', at: Date.parse('2026-12-03T18:00:00Z') },
      { id: 's2', title: 's2', status: 'done', at: Date.parse('2026-12-03T18:00:00Z') },
      { id: 's4', title: 'Trailblazer', status: 'running', at: Date.parse('2026-12-03T18:00:00Z') },
      { id: 's10', title: 's10', status: 'running', at: Date.parse('2026-12-03T18:00:00Z') },
    ]);
    expect(['working', 'waiting', 'idle', 'done', 'failed', 'draft'].map(subtaskStatus)).toEqual(['running', 'running', 'queued', 'done', 'failed', 'queued']);
  });

  it('counts done ones only, so a failed subtask never completes its parent, and 1/1 is complete', () => {
    expect(subtaskProgress([sub('a', 'done'), sub('b', 'failed'), sub('c', 'running'), sub('d', 'queued')])).toEqual({ done: 1, total: 4, complete: false });
    expect(subtaskProgress([sub('a', 'done')])).toEqual({ done: 1, total: 1, complete: true });
    expect(subtaskProgress([sub('a', 'done'), sub('b', 'failed')]).complete).toBe(false);
    expect(subtaskProgress([])).toEqual({ done: 0, total: 0, complete: false });
  });

  it('is due a read until read, once the thread acts, and while one still moves', () => {
    expect(subtasksDue(undefined, 5)).toBe(true);
    expect(subtasksDue({ at: 5, items: [sub('a', 'done'), sub('b', 'failed')] }, 5)).toBe(false);
    expect(subtasksDue({ at: 5, items: [] }, 5)).toBe(false);
    expect(subtasksDue({ at: 5, items: [] }, 6)).toBe(true);
    expect(subtasksDue({ at: 5, items: [sub('a', 'done'), sub('b', 'running')] }, 5)).toBe(true);
    expect(subtasksDue({ at: 5, items: [sub('a', 'queued')] }, 5)).toBe(true);
  });

  it('opens while running and folds on its own once every one is done, unless you chose, either way', () => {
    expect(subtasksOpen('r', false, {})).toBe(true);
    expect(subtasksOpen('r', true, {})).toBe(false);
    expect(subtasksOpen('r', false, { r: false })).toBe(false);
    expect(subtasksOpen('r', true, { r: true })).toBe(true);
    expect(keptOpen({ r: true, gone: false }, new Set(['r', 'other']))).toEqual({ r: true });
  });

  it('shows up to the cap, giving up done ones first from the top, then the rest behind Show all', () => {
    const few = Array.from({ length: SUBTASK_CAP }, (_, i) => sub(`s${i}`, 'queued'));
    expect(shownSubtasks(few)).toEqual({ shown: few, more: 0 });
    const many = [...Array.from({ length: 10 }, (_, i) => sub(`d${i}`, 'done')), ...Array.from({ length: 10 }, (_, i) => sub(`q${i}`, i < 3 ? 'running' : 'queued'))];
    const { shown, more } = shownSubtasks(many);
    expect(shown.map((s) => s.id)).toEqual(['d8', 'd9', 'q0', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9']);
    expect(more).toBe(8);
    const queued = Array.from({ length: 30 }, (_, i) => sub(`q${i}`, 'queued'));
    expect(shownSubtasks(queued)).toEqual({ shown: queued.slice(0, SUBTASK_CAP), more: 30 - SUBTASK_CAP });
    expect(shownSubtasks(queued, true)).toEqual({ shown: queued, more: 0 });
  });

  it('puts a thread’s subtasks on its row once read and when it has any, and an issue’s threads’ on the issue’s row', () => {
    const t = (id: string, subtasks?: FlightSubtask[]): FlightThread => ({ id, captainId: 'cap1', title: id, status: 'working', at: 1, ...(subtasks ? { subtasks } : {}) });
    const issue: CrewIssue = { id: 'i1', code: 'ORB-4', title: 'Badges v2', state: 'In progress', at: 1, captainId: 'cap1', threads: ['th_i'] };
    const groups = flightGroups([cap], [t('th_read', [sub('a', 'done'), sub('b', 'running')]), t('th_none', []), t('th_loading'), t('th_i', [sub('c', 'failed')])], [], 10, [], null, [issue]);
    const rows = new Map(groups[0]!.rows.map((r) => [r.key, r]));
    expect(rows.get('th_read')!.subtasks!.map((s) => s.id)).toEqual(['a', 'b']);
    expect('subtasks' in rows.get('th_none')!).toBe(false);
    expect('subtasks' in rows.get('th_loading')!).toBe(false);
    expect(rows.get('i1')!.subtasks!.map((s) => s.id)).toEqual(['c']);
  });
});
