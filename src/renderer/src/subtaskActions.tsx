// Subtask edits shared by the task page and the list: each reads the task as it is now and is one undoable step.
import type { ReactNode } from 'react';
import { t as tr } from '../../shared/i18n';
import { movedSubtask, toggledSubtask } from '../../shared/tasksModel';
import type { ChecklistItem } from '../../shared/types';
import { act, getModel } from './data';
import { closeTop, pushLayer, topLayer } from './store';

function edit(id: string, next: (list: ChecklistItem[]) => ChecklistItem[] | null, msg?: ReactNode): void {
  const t = getModel().task(id);
  const checklist = t && next(t.checklist);
  if (checklist) void act({ kind: 'updateTask', id, patch: { checklist } }, msg);
}

/** Adds a subtask at the end, or after `after`. */
export const addSubtask = (id: string, text: string, after?: number): void =>
  edit(id, (l) => {
    const at = after === undefined ? l.length : after + 1;
    return text.trim() ? [...l.slice(0, at), { text: text.trim(), done: false }, ...l.slice(at)] : null;
  });

export const renameSubtaskTo = (id: string, i: number, text: string): void =>
  edit(id, (l) => (l[i] && text.trim() && text.trim() !== l[i].text ? l.map((x, j) => (j === i ? { ...x, text: text.trim() } : x)) : null));

export const toggleSubtask = (id: string, i: number): void => edit(id, (l) => (l[i] ? l.map((x, j) => (j === i ? toggledSubtask(x) : x)) : null));

/** Moves the subtask at `from` to slot `to`, counted before the move (movedSubtask). */
export const moveSubtask = (id: string, from: number, to: number): void =>
  edit(id, (l) => (l[from] && to !== from && to !== from + 1 ? movedSubtask(l, from, to) : null), tr('tasks.subtask.moved'));

export const duplicateSubtask = (id: string, i: number): void =>
  edit(id, (l) => (l[i] ? [...l.slice(0, i + 1), { ...l[i], done: false }, ...l.slice(i + 1)] : null), tr('tasks.subtask.duplicated'));

export const deleteSubtask = (id: string, i: number): void => edit(id, (l) => (l[i] ? l.filter((_, j) => j !== i) : null), tr('tasks.subtask.deleted'));

export const setSubtaskDate = (id: string, i: number, date: string): void =>
  edit(id, (l) =>
    l[i]
      ? l.map((x, j) => {
          if (j !== i) return x;
          const next = { ...x };
          if (date) next.date = date;
          else delete next.date;
          return next;
        })
      : null,
  );

/** The subtask's right-click menu at (x, y), the same menu a task row opens, with what applies to a subtask. */
export function openSubtaskMenu(x: number, y: number, id: string, i: number): void {
  while (topLayer()) closeTop();
  pushLayer({ kind: 'popover', type: 'ctx', x, y, sub: `${id}:${i}` });
}
