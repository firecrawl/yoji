// A task's Activity: what changed on it, recorded at the one place every task write goes through (commit in
// convex/lib.ts, via convex/taskActivity.ts), and the comments left on it, shown together as one timeline in time order.
// What a change looks like, how a burst of small edits folds into one entry, and the timeline itself live here, so the
// server and both apps agree on them.
import type { Key } from './i18n';
import { longDate } from './time';
import { PRIO_KEY, STATUS_KEY, type ChecklistItem, type Status, type TaskOwner } from './types';

/** Who made a change: you, yoji Agent, or yoji itself (closing a launch task the day after its launch). */
export type ActivityActor = 'you' | 'agent' | 'yoji';

/** Changes from one value to another; a burst of them by the same actor folds into one entry from the first value to the last. */
export const VALUE_KINDS = ['status', 'priority', 'owner', 'due', 'project', 'title', 'link', 'subtaskRenamed'] as const;
export type ValueKind = (typeof VALUE_KINDS)[number];
/** Changes to a set: labels added and removed, or subtasks added, completed, reopened or removed (named in `added`). */
export type ListKind = 'labels' | 'subtaskAdded' | 'subtaskDone' | 'subtaskReopened' | 'subtaskRemoved';
export type ActivityKind = 'created' | 'notes' | ValueKind | ListKind;

export interface ActivityChange {
  kind: ActivityKind;
  from?: string;
  to?: string;
  added?: string[];
  removed?: string[];
}

export interface ActivityEvent extends ActivityChange {
  at: number;
  /** Missing on what the timeline derives from the task itself, where yoji can't know who did it. */
  actor?: ActivityActor;
  derived?: boolean;
}

/** What of a task its Activity follows. `when` is the date it shows: its session's day, else its day, else its due date. */
export interface TaskSnapshot {
  status: Status;
  priority: number;
  title: string;
  notes: string;
  tags: string[];
  checklist: ChecklistItem[];
  link: string;
  project?: string;
  owner?: TaskOwner;
  day?: string;
  due?: string;
  when?: string;
}

/** Edits by the same actor this close together fold into one entry. */
export const MERGE_MS = 5 * 60_000;
/** What the actor who made a task does to it this soon after (yoji Agent adding the subtasks it planned) is part of making it. */
export const CREATE_QUIET_MS = 3_000;
/** The most names one entry keeps for a list change. */
const LIST_MAX = 12;

const dateOf = (t: TaskSnapshot): string | undefined => t.when || t.day || t.due || undefined;
const opt = (s: string | undefined | null): string | undefined => (s ? s : undefined);
const same = (a: string | undefined, b: string | undefined): boolean => (a ?? '') === (b ?? '');

function value(kind: ValueKind, from: string | undefined, to: string | undefined): ActivityChange[] {
  if (same(from, to)) return [];
  return [{ kind, ...(from ? { from } : {}), ...(to ? { to } : {}) }];
}

/**
 * A checklist's changes: subtasks matched by their text (the first unmatched one with the same text), so a reorder is
 * no change. One subtask whose text changed in place, with nothing else added or removed, is a rename.
 */
function checklistChanges(a: ChecklistItem[], b: ChecklistItem[]): ActivityChange[] {
  const used = new Set<number>(), done: string[] = [], reopened: string[] = [], added: string[] = [];
  const pairs: [number, number][] = [];
  b.forEach((it, j) => {
    const i = a.findIndex((x, k) => !used.has(k) && x.text === it.text);
    if (i < 0) return void added.push(it.text);
    used.add(i);
    pairs.push([i, j]);
    if (!a[i]!.done && it.done) done.push(it.text);
    if (a[i]!.done && !it.done) reopened.push(it.text);
  });
  const removed = a.flatMap((x, i) => (used.has(i) ? [] : [x.text]));
  const out: ActivityChange[] = [];
  if (added.length === 1 && removed.length === 1 && a.length === b.length) out.push({ kind: 'subtaskRenamed', from: removed[0], to: added[0] });
  else {
    if (added.length) out.push({ kind: 'subtaskAdded', added: added.slice(0, LIST_MAX) });
    if (removed.length) out.push({ kind: 'subtaskRemoved', added: removed.slice(0, LIST_MAX) });
  }
  if (done.length) out.push({ kind: 'subtaskDone', added: done.slice(0, LIST_MAX) });
  if (reopened.length) out.push({ kind: 'subtaskReopened', added: reopened.slice(0, LIST_MAX) });
  return out;
}

const closedStatus = (s: Status) => s === 'done' || s === 'canceled';

/** What one write to a subtask shows on its task's Activity: added, removed, completed, reopened or renamed. */
export function subtaskChanges(before: { title: string; status: Status } | null, after: { title: string; status: Status } | null): ActivityChange[] {
  if (!before && !after) return [];
  if (!before) return [{ kind: 'subtaskAdded', added: [after!.title] }];
  if (!after) return [{ kind: 'subtaskRemoved', added: [before.title] }];
  const out: ActivityChange[] = [];
  if (before.title !== after.title) out.push({ kind: 'subtaskRenamed', from: before.title, to: after.title });
  if (!closedStatus(before.status) && closedStatus(after.status)) out.push({ kind: 'subtaskDone', added: [after.title] });
  if (closedStatus(before.status) && !closedStatus(after.status)) out.push({ kind: 'subtaskReopened', added: [after.title] });
  return out;
}

/** What one write changed on a task, in the order the timeline lists them. A new task is just "created"; a deleted one has no entry. */
export function taskChanges(before: TaskSnapshot | null, after: TaskSnapshot | null): ActivityChange[] {
  if (!after) return [];
  if (!before) return [{ kind: 'created' }];
  const out: ActivityChange[] = [
    ...value('status', before.status, after.status),
    ...value('priority', before.priority ? String(before.priority) : undefined, after.priority ? String(after.priority) : undefined),
    ...((before.owner?.id ?? '') !== (after.owner?.id ?? '') ? [{ kind: 'owner' as const, ...(before.owner ? { from: before.owner.name } : {}), ...(after.owner ? { to: after.owner.name } : {}) }] : []),
    ...value('due', dateOf(before), dateOf(after)),
    ...value('project', opt(before.project), opt(after.project)),
    ...value('title', opt(before.title), opt(after.title)),
    ...(before.notes !== after.notes ? [{ kind: 'notes' as const }] : []),
    ...value('link', opt(before.link), opt(after.link)),
  ];
  const added = after.tags.filter((x) => !before.tags.includes(x)), removed = before.tags.filter((x) => !after.tags.includes(x));
  if (added.length || removed.length) out.push({ kind: 'labels', ...(added.length ? { added } : {}), ...(removed.length ? { removed } : {}) });
  out.push(...checklistChanges(before.checklist, after.checklist));
  return out;
}

const uniq = (xs: string[]): string[] => [...new Set(xs)].slice(0, LIST_MAX);

/**
 * Folds a change into the newest entry when the same actor made the same kind of change within MERGE_MS: a value keeps
 * its first `from` and takes the new `to` (and goes when it ends where it started, as a quick undo does), labels net
 * out, and list changes join. 'separate' means the change gets its own entry; null means the newest entry goes.
 */
export function mergeChange(prev: ActivityEvent, next: ActivityChange & { at: number; actor: ActivityActor }): ActivityEvent | null | 'separate' {
  if (prev.derived || prev.kind !== next.kind || prev.actor !== next.actor || next.at - prev.at > MERGE_MS || next.kind === 'created') return 'separate';
  const at = next.at;
  if ((VALUE_KINDS as readonly string[]).includes(next.kind)) {
    if (next.kind === 'subtaskRenamed' && !same(prev.to, next.from)) return 'separate';
    const merged: ActivityEvent = { kind: next.kind, at, actor: next.actor, ...(prev.from ? { from: prev.from } : {}), ...(next.to ? { to: next.to } : {}) };
    return same(merged.from, merged.to) ? null : merged;
  }
  if (next.kind === 'notes') return { ...prev, at };
  if (next.kind === 'labels') {
    const added = new Set(prev.added ?? []), removed = new Set(prev.removed ?? []);
    for (const x of next.added ?? []) if (!removed.delete(x)) added.add(x);
    for (const x of next.removed ?? []) if (!added.delete(x)) removed.add(x);
    if (!added.size && !removed.size) return null;
    return { kind: 'labels', at, actor: next.actor, ...(added.size ? { added: [...added] } : {}), ...(removed.size ? { removed: [...removed] } : {}) };
  }
  return { ...prev, at, added: uniq([...(prev.added ?? []), ...(next.added ?? [])]) };
}

export interface ActivityFile {
  name: string;
  type: string;
  bytes: number;
  url: string | null;
}

export interface ActivityComment {
  id: string;
  /** The comment this one replies to, which is always a thread's first comment. */
  parent?: string;
  at: number;
  text: string;
  editedAt?: number;
  files: ActivityFile[];
}

export type TimelineItem =
  | { type: 'event'; key: string; event: ActivityEvent }
  | { type: 'comment'; key: string; comment: ActivityComment; replies: ActivityComment[] }
  | { type: 'fold'; key: string; events: ActivityEvent[] };

/** What the timeline knows of the task itself, for what it can honestly show from before Activity was recorded. */
export interface TimelineTask {
  createdAt: number;
  status: Status;
  completedAt?: number;
  autoClosed?: { at: number };
}

/**
 * The recorded entries and comments in time order, plus what the task itself proves happened when nothing recorded it:
 * when it was made (without saying who), when it was completed, and when yoji closed it after its launch. A reply sits
 * in its thread, oldest first, under the comment it answers, which keeps its own place in time; one whose comment is
 * gone stands on its own.
 */
export function activityTimeline(events: readonly ActivityEvent[], comments: readonly ActivityComment[], task: TimelineTask): Exclude<TimelineItem, { type: 'fold' }>[] {
  const all: ActivityEvent[] = [...events], ids = new Set(comments.map((c) => c.id));
  if (!events.some((e) => e.kind === 'created')) all.push({ kind: 'created', at: task.createdAt, derived: true });
  const doneAt = (at: number) => events.some((e) => e.kind === 'status' && e.to === 'done' && Math.abs(e.at - at) < 60_000);
  if (task.autoClosed && !doneAt(task.autoClosed.at)) all.push({ kind: 'status', to: 'done', at: task.autoClosed.at, actor: 'yoji', derived: true });
  else if (task.status === 'done' && task.completedAt && !task.autoClosed && !doneAt(task.completedAt)) all.push({ kind: 'status', to: 'done', at: task.completedAt, derived: true });
  const items: Exclude<TimelineItem, { type: 'fold' }>[] = [
    ...all.map((event, i) => ({ type: 'event' as const, key: `e${event.at}-${i}`, event })),
    ...comments
      .filter((c) => !c.parent || !ids.has(c.parent))
      .map((comment) => ({ type: 'comment' as const, key: `c${comment.id}`, comment, replies: comments.filter((r) => r.parent === comment.id).sort((a, b) => a.at - b.at) })),
  ];
  const rank = (x: (typeof items)[number]) => (x.type === 'event' && x.event.kind === 'created' ? 0 : x.type === 'event' ? 1 : 2);
  const at = (x: (typeof items)[number]) => (x.type === 'event' ? x.event.at : x.comment.at);
  return items.map((x, i) => ({ x, i })).sort((p, q) => at(p.x) - at(q.x) || rank(p.x) - rank(q.x) || p.i - q.i).map((p) => p.x);
}

/** A run of more changes than this between comments folds its middle away, behind "Show N more". */
export const FOLD_AT = 6;

/** The timeline with each long run of changes folded to its first two and last two, unless `open`. */
export function foldRuns(items: readonly Exclude<TimelineItem, { type: 'fold' }>[], open: boolean): TimelineItem[] {
  if (open) return [...items];
  const out: TimelineItem[] = [];
  let run: Extract<TimelineItem, { type: 'event' }>[] = [];
  const flush = () => {
    if (run.length > FOLD_AT) out.push(...run.slice(0, 2), { type: 'fold', key: `f${run[2]!.key}`, events: run.slice(2, -2).map((x) => x.event) }, ...run.slice(-2));
    else out.push(...run);
    run = [];
  };
  for (const x of items) {
    if (x.type === 'event') run.push(x);
    else {
      flush();
      out.push(x);
    }
  }
  flush();
  return out;
}

/** How long ago, as the timeline says it: "just now", "5m ago", "3h ago", "2d ago", "3w ago", "5mo ago", "2y ago". */
export function activityAgo(ms: number, now: number, t: (key: Key, vars?: Record<string, string | number>) => string): string {
  const s = Math.max(0, now - ms) / 1000, d = s / 86400;
  if (s < 45) return t('time.justNow');
  const age = s < 3600 ? t('time.ageM', { n: Math.max(1, Math.floor(s / 60)) }) : s < 86400 ? t('time.ageH', { n: Math.floor(s / 3600) }) : d < 7 ? t('time.ageD', { n: Math.floor(d) }) : d < 30 ? t('time.ageW', { n: Math.floor(d / 7) }) : d < 365 ? t('time.ageMo', { n: Math.floor(d / 30) }) : t('time.ageY', { n: Math.floor(d / 365) });
  return t('time.ago', { age });
}

/** The sentence for an entry: its message and the values for its slots. `who` is left for the app to draw as the actor. */
export interface Phrase {
  key: Key;
  vars: Record<string, string | number>;
}

const STATUSES = new Set(Object.keys(STATUS_KEY));
const listOf = (xs: string[] | undefined): string => (xs ?? []).join(', ');

/** The sentence an entry reads as. `project` names a project by id (undefined when it's gone). */
export function eventPhrase(e: ActivityEvent, t: (key: Key) => string, project: (id: string) => string | undefined): Phrase {
  const status = (s: string | undefined) => (s && STATUSES.has(s) ? t(STATUS_KEY[s as Status]) : (s ?? ''));
  const prio = (p: string | undefined) => t(PRIO_KEY[Number(p ?? 0)] ?? PRIO_KEY[0]);
  const date = (k: string | undefined) => (k ? longDate(k) : '');
  const proj = (id: string | undefined) => (id ? (project(id) ?? t('tasks.activity.goneProject')) : '');
  const has = (x: string | undefined): x is string => !!x;
  switch (e.kind) {
    case 'created':
      return { key: e.actor ? 'tasks.activity.created' : 'tasks.activity.createdBare', vars: {} };
    case 'status':
      if (e.actor === 'yoji' && e.to === 'done') return { key: 'tasks.activity.autoClosed', vars: {} };
      if (!e.actor) return { key: 'tasks.activity.statusBare', vars: { to: status(e.to) } };
      return has(e.from) ? { key: 'tasks.activity.status', vars: { from: status(e.from), to: status(e.to) } } : { key: 'tasks.activity.statusTo', vars: { to: status(e.to) } };
    case 'priority':
      return has(e.to) ? { key: 'tasks.activity.priority', vars: { to: prio(e.to) } } : { key: 'tasks.activity.priorityOff', vars: {} };
    case 'owner':
      return has(e.to) ? { key: 'tasks.activity.owner', vars: { to: e.to } } : { key: 'tasks.activity.ownerOff', vars: { from: e.from ?? '' } };
    case 'due':
      if (!has(e.to)) return { key: 'tasks.activity.dueOff', vars: {} };
      return has(e.from) ? { key: 'tasks.activity.due', vars: { to: date(e.to) } } : { key: 'tasks.activity.dueSet', vars: { to: date(e.to) } };
    case 'project':
      if (!has(e.to)) return { key: 'tasks.activity.projectOff', vars: { from: proj(e.from) } };
      return has(e.from) ? { key: 'tasks.activity.project', vars: { from: proj(e.from), to: proj(e.to) } } : { key: 'tasks.activity.projectTo', vars: { to: proj(e.to) } };
    case 'title':
      return { key: 'tasks.activity.title', vars: { to: e.to ?? '' } };
    case 'notes':
      return { key: 'tasks.activity.notes', vars: {} };
    case 'link':
      return { key: !has(e.to) ? 'tasks.activity.linkOff' : has(e.from) ? 'tasks.activity.link' : 'tasks.activity.linkAdded', vars: {} };
    case 'labels':
      if (e.added?.length && e.removed?.length) return { key: 'tasks.activity.labels', vars: { added: listOf(e.added), removed: listOf(e.removed) } };
      return e.added?.length ? { key: 'tasks.activity.labelsAdded', vars: { labels: listOf(e.added), count: e.added.length } } : { key: 'tasks.activity.labelsRemoved', vars: { labels: listOf(e.removed), count: e.removed?.length ?? 0 } };
    case 'subtaskRenamed':
      return { key: 'tasks.activity.subtaskRenamed', vars: { from: e.from ?? '', to: e.to ?? '' } };
    case 'subtaskAdded':
    case 'subtaskDone':
    case 'subtaskReopened':
    case 'subtaskRemoved':
      return { key: `tasks.activity.${e.kind}`, vars: { items: listOf(e.added), count: e.added?.length ?? 0 } };
  }
}
