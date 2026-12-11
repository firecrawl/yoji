import { describe, expect, it } from 'vitest';
import { Model } from './model';
import { dateTone, rowMeta } from './rowMeta';
import { DEFAULT_TAGS, type Task } from './types';

const T = (num: number, f: Partial<Task> = {}): Task => ({
  _id: 't' + num, _creationTime: 0, num, title: 'Task ' + num, notes: '', status: 'todo', priority: 0, tags: [],
  length: 60, link: '', checklist: [], createdAt: num, updatedAt: num, ...f,
});
const tags = DEFAULT_TAGS.map((t, i) => ({ ...t, _id: 'g' + i, _creationTime: 0 }));
const D = { tags: true, project: true, due: true, when: true };
const today = '2026-10-15';

describe('row date chip', () => {
  it('shows only the schedule when a scheduled task also has a deadline', () => {
    const t = T(1, { day: today, due: '2026-10-14' });
    const meta = rowMeta(new Model({ tasks: [t], sessions: [], tags, nextNum: 2 }), t, D, false, today);
    expect(meta.due).toBeUndefined();
    expect(meta.when?.label).toBeTruthy();
  });

  it('shows the deadline for an unscheduled task', () => {
    const t = T(1, { due: '2026-10-14' });
    const meta = rowMeta(new Model({ tasks: [t], sessions: [], tags, nextNum: 2 }), t, D, false, today);
    expect(meta.when).toBeUndefined();
    expect(meta.due?.tone).toBe('late');
  });
});

describe('row chips', () => {
  it('never shows a length chip, even when old saved display options still turn length on', () => {
    const t = T(1, { length: 45, tags: ['website'], day: today });
    const meta = rowMeta(new Model({ tasks: [t], sessions: [], tags, nextNum: 2 }), t, { ...D, length: true } as typeof D, false, today);
    expect(Object.keys(meta).sort()).toEqual(['tag', 'when']);
    expect(JSON.stringify(meta)).not.toContain('45');
  });
});

describe('date tone', () => {
  it('is red once missed, orange today, yellow in the next two days, plain after', () => {
    expect(dateTone('2026-10-14', today)).toBe('late');
    expect(dateTone(today, today)).toBe('today');
    expect(dateTone(today, today, true)).toBe('late');
    expect(dateTone('2026-10-16', today)).toBe('soon');
    expect(dateTone('2026-10-17', today)).toBe('soon');
    expect(dateTone('2026-10-18', today)).toBe('');
  });
});
