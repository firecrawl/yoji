// The pure half of the Convex connection, shared by desktop and mobile: which mutation each op calls,
// the snapshot put together from its split queries, the optimistic updates that apply the shared rules to it,
// and how undo puts documents back. Each app owns its client, undo stack and toasts.
import type { OptimisticLocalStore } from 'convex/browser';
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from 'convex/server';
import { ConvexError } from 'convex/values';
import { api } from '../../convex/_generated/api';
import { applyOp, Draft, numbersFor, type Op } from './ops';
import { newTaskProject, preferredProjectId } from './projects';
import { TASK_PAGE } from './types';

export type OpReturn = FunctionReturnType<typeof api.tasks.create>;
export type UndoEntry = OpReturn['undo'][number];

export function errorText(e: unknown): string {
  if (e instanceof ConvexError) return String(e.data);
  if (e instanceof Error) {
    const m = e.message.match(/Uncaught ConvexError: ([^\n]+)/);
    return m ? m[1] : e.message.split('\n')[0];
  }
  return String(e);
}

export const OP_REFS = {
  createTask: api.tasks.create,
  updateTask: api.tasks.update,
  setStatus: api.tasks.setStatus,
  setPriority: api.tasks.setPriority,
  setLength: api.tasks.setLength,
  schedule: api.tasks.schedule,
  unschedule: api.tasks.unschedule,
  setDay: api.tasks.setDay,
  attach: api.tasks.attach,
  detach: api.tasks.detach,
  deleteTask: api.tasks.remove,
  createSession: api.sessions.create,
  keepSession: api.sessions.keep,
  updateSession: api.sessions.update,
  renameSession: api.sessions.rename,
  toggleSessionTag: api.sessions.toggleTag,
  moveSession: api.sessions.move,
  deleteSession: api.sessions.remove,
} as const;

/** The mutation and arguments for an op: each op's fields are exactly its mutation's arguments. */
export function opCall(op: Op): { ref: FunctionReference<'mutation', 'public', Record<string, unknown>, OpReturn>; args: Record<string, unknown> } {
  const { kind, ...args } = op;
  return { ref: OP_REFS[kind] as unknown as FunctionReference<'mutation', 'public', Record<string, unknown>, OpReturn>, args: args };
}

/** The snapshot data:snapshot answers, which the split queries put together the same. */
export type Snap = FunctionReturnType<typeof api.data.snapshot>;
type Read = <Q extends FunctionReference<'query'>>(query: Q, args: FunctionArgs<Q>) => FunctionReturnType<Q> | undefined;

/**
 * The snapshot from data:numbers, data:sessions, data:tags, data:projects and a data:tasks query per page, tasks in the
 * order they were made, as data:snapshot has them; undefined while a part is loading. The last page lies past the
 * newest task, so it counts as empty until it loads.
 */
export function readSnapshot(read: Read): Snap | undefined {
  const numbers = read(api.data.numbers, {}), sessions = read(api.data.sessions, {}), tags = read(api.data.tags, {}), projects = read(api.data.projects, {});
  if (!numbers || !sessions || !tags || !projects) return undefined;
  const tasks: Snap['tasks'] = [];
  for (let page = 0; page < numbers.pages; page++) {
    const found = read(api.data.tasks, { page });
    if (found) tasks.push(...found);
    else if (page < numbers.pages - 1) return undefined;
  }
  return { tasks: tasks.sort((a, b) => a._creationTime - b._creationTime), sessions, tags, projects, nextNum: numbers.nextNum };
}

const same = <T,>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const byPage = (tasks: Snap['tasks']) => {
  const pages = new Map<number, Snap['tasks']>();
  for (const t of tasks) {
    const page = Math.floor(t.num / TASK_PAGE), list = pages.get(page);
    if (list) list.push(t);
    else pages.set(page, [t]);
  }
  return pages;
};

/** Writes `after` into the local store's split queries, setting only the parts and task pages that differ from `before`. */
function writeSnapshot(store: OptimisticLocalStore, before: Snap, after: Snap): void {
  if (after.tasks !== before.tasks) {
    const was = byPage(before.tasks), now = byPage(after.tasks);
    for (const page of new Set([...was.keys(), ...now.keys()])) {
      const list = now.get(page) ?? [];
      if (!same(was.get(page) ?? [], list)) store.setQuery(api.data.tasks, { page }, list);
    }
  }
  if (!same(before.sessions, after.sessions)) store.setQuery(api.data.sessions, {}, after.sessions);
  if (!same(before.tags, after.tags)) store.setQuery(api.data.tags, {}, after.tags);
  if (!same(before.projects, after.projects)) store.setQuery(api.data.projects, {}, after.projects);
  const numbers = store.getQuery(api.data.numbers, {});
  if (numbers && after.nextNum !== before.nextNum) store.setQuery(api.data.numbers, {}, { ...numbers, nextNum: after.nextNum });
}

const localSnapshot = (store: OptimisticLocalStore) => readSnapshot((query, args) => store.getQuery(query, args));

/** What watchSnapshot needs of a client: ConvexReactClient's watchQuery, or the main process's stand-in for it. */
export interface Watch<T> {
  localQueryResult(): T | undefined;
  onUpdate(callback: () => void): () => void;
}
export type WatchQuery = <Q extends FunctionReference<'query'>>(query: Q, args: FunctionArgs<Q>) => Watch<FunctionReturnType<Q>>;

/** Pages of tasks watched before data:numbers answers, so a cold start with up to FIRST_PAGES pages needs one round trip. */
const FIRST_PAGES = 8;

/**
 * Watches the snapshot's split queries and calls `onSnapshot` with the whole snapshot, pending optimistic updates
 * included, each time a part changes. A part that fails calls `onError`. Answers what stops watching.
 */
export function watchSnapshot(watchQuery: WatchQuery, onSnapshot: (snap: Snap) => void, onError: (error: unknown) => void): () => void {
  const watch = <T,>(w: Watch<T>) => ({ watch: w, off: w.onUpdate(update) });
  const fixed = { numbers: watch(watchQuery(api.data.numbers, {})), sessions: watch(watchQuery(api.data.sessions, {})), tags: watch(watchQuery(api.data.tags, {})), projects: watch(watchQuery(api.data.projects, {})) };
  const pages = new Map<number, ReturnType<typeof watch<Snap['tasks']>>>();
  let parts: unknown[] = [];
  function update(): void {
    let count: number | undefined;
    try {
      count = fixed.numbers.watch.localQueryResult()?.pages;
    } catch {}
    for (const [page, { off }] of pages) {
      if (count === undefined || page < count) continue;
      off();
      pages.delete(page);
    }
    for (let page = 0; page < (count ?? FIRST_PAGES); page++) if (!pages.has(page)) pages.set(page, watch(watchQuery(api.data.tasks, { page })));
    try {
      const now = [...Object.values(fixed), ...pages.values()].map(({ watch }) => watch.localQueryResult());
      if (same(parts, now)) return;
      const snap = readSnapshot((query, args) => {
        const name = getFunctionName(query), held = name === 'data:tasks' ? pages.get((args as { page: number }).page) : fixed[name.slice('data:'.length) as keyof typeof fixed];
        return held?.watch.localQueryResult() as FunctionReturnType<typeof query> | undefined;
      });
      if (!snap) return;
      parts = now;
      onSnapshot(snap);
    } catch (error) {
      onError(error);
    }
  }
  update();
  return () => {
    for (const { off } of [...Object.values(fixed), ...pages.values()]) off();
    pages.clear();
  };
}

const withTime = <T extends { _id: string; _creationTime?: number }>(d: T): T & { _creationTime: number } => (d._creationTime === undefined ? { ...d, _creationTime: Date.now() } : (d as T & { _creationTime: number }));

/** Applies an op to the cached snapshot with the same rules the server runs. */
export const optimisticOp = (op: Op) => optimisticOps([op]);

/** The edits tasks:batch takes, all of them applied to one draft in order. */
export type BatchOp = Extract<Op, { kind: 'updateTask' | 'setStatus' | 'setPriority' | 'schedule' | 'unschedule' | 'deleteTask' }>;

/** Applies ops in order to the cached snapshot, as one update. */
export function optimisticOps(ops: readonly Op[]) {
  return (store: OptimisticLocalStore): void => {
    const snap = localSnapshot(store);
    if (!snap) return;
    const d = new Draft(snap.tasks, snap.sessions);
    let nextNum = snap.nextNum;
    for (const op of ops) {
      applyOp(d, op, { now: Date.now(), num: nextNum });
      nextNum += numbersFor(op);
    }
    const { tasks, sessions } = d.current();
    writeSnapshot(store, snap, {
      ...snap,
      tasks: tasks.map(withTime),
      sessions: sessions.map(withTime),
      nextNum,
    } as unknown as Snap);
  };
}

/** Puts the documents in undo entries back into the cached snapshot. */
export function restoreLocal(store: OptimisticLocalStore, entries: UndoEntry[]): void {
  const snap = localSnapshot(store);
  if (!snap) return;
  const tasks = new Map<string, (typeof snap.tasks)[number]>(snap.tasks.map((t) => [t._id, t]));
  const sessions = new Map<string, (typeof snap.sessions)[number]>(snap.sessions.map((s) => [s._id, s]));
  const projects = new Map<string, (typeof snap.projects)[number]>(snap.projects.map((p) => [p._id, p]));
  const tags = new Map<string, (typeof snap.tags)[number]>(snap.tags.map((g) => [g._id, g]));
  let nextNum = snap.nextNum;
  for (const e of entries) {
    if (e.table === 'counter') {
      if (nextNum === e.after + 1) nextNum = e.before + 1;
    } else if (e.table === 'tags') {
      if (!e.before) tags.delete(e.id);
      else tags.set(e.id, { _id: e.id, _creationTime: tags.get(e.id)?._creationTime ?? Date.now(), ...e.before } as never);
    } else if (e.table === 'projects') {
      if (!e.before) projects.delete(e.id);
      else projects.set(e.id, { _id: e.id, _creationTime: projects.get(e.id)?._creationTime ?? Date.now(), ...e.before } as never);
    } else if (e.table === 'sessions') {
      if (!e.before) sessions.delete(e.id);
      else sessions.set(e.id, { _id: e.id, _creationTime: sessions.get(e.id)?._creationTime ?? Date.now(), ...e.before, draft: sessions.get(e.id)?.draft } as never);
    } else if (!e.before) tasks.delete(e.id);
    else tasks.set(e.id, { _id: e.id, _creationTime: tasks.get(e.id)?._creationTime ?? Date.now(), ...e.before } as never);
  }
  writeSnapshot(store, snap, { ...snap, tasks: [...tasks.values()], sessions: [...sessions.values()], projects: [...projects.values()], tags: [...tags.values()].sort((a, b) => a.order - b.order), nextNum });
}

/** Undo entries with temporary ids swapped for the real ids an undo restored under. */
export function remapEntries(entries: UndoEntry[] | null, remap: Record<string, string>): UndoEntry[] | null {
  const m = (id: string) => remap[id] ?? id;
  return (
    entries?.map((e) => {
      if (e.table === 'counter') return e;
      if (e.table === 'tasks' && e.before) {
        const b = e.before;
        return { ...e, id: m(e.id), before: { ...b, ...(b.sessionId ? { sessionId: m(b.sessionId) as never } : {}), ...(b.project ? { project: m(b.project) } : {}), ...(b.parent ? { parent: m(b.parent) } : {}) } };
      }
      return { ...e, id: m(e.id) } as UndoEntry;
    }) ?? null
  );
}

export type ProjectCall =
  | { kind: 'create'; name: string; color: string }
  | { kind: 'update'; id: string; name?: string; color?: string; order?: number; icon?: string; homeAndCalendar?: boolean }
  | { kind: 'remove'; id: string };

export type TagCall =
  | { kind: 'create'; name: string; color: string }
  | { kind: 'update'; id: string; name?: string; color?: string; order?: number }
  | { kind: 'remove'; id: string };

type CallRef = FunctionReference<'mutation', 'public', Record<string, unknown>, { id?: string; undo: UndoEntry[] }>;

export function projectCall(call: ProjectCall): { ref: CallRef; args: Record<string, unknown> } {
  const { kind, ...args } = call;
  return { ref: { create: api.projects.create, update: api.projects.update, remove: api.projects.remove }[kind] as unknown as CallRef, args: args };
}

export function tagCall(call: TagCall): { ref: CallRef; args: Record<string, unknown> } {
  const { kind, ...args } = call;
  return { ref: { create: api.tags.create, update: api.tags.update, remove: api.tags.remove }[kind] as unknown as CallRef, args: args };
}

/** A project edit on the cached snapshot. Deleting a project moves its tasks where the server does (convex/projects.ts remove). */
export function optimisticProject(call: ProjectCall) {
  return (store: OptimisticLocalStore): void => {
    const snap = localSnapshot(store);
    if (!snap) return;
    let projects = snap.projects;
    if (call.kind === 'remove') projects = projects.filter((p) => p._id !== call.id);
    if (call.kind === 'update') projects = projects.map((p) => (p._id === call.id ? { ...p, ...call, _id: p._id } : p)).sort((a, b) => a.order - b.order);
    const to = call.kind === 'remove' ? newTaskProject(projects, null, preferredProjectId()) : undefined;
    const tasks = call.kind === 'remove' ? snap.tasks.map((t) => (t.project === call.id ? { ...t, project: to } : t)) : snap.tasks;
    writeSnapshot(store, snap, { ...snap, projects, tasks });
  };
}

/** A tag edit on the cached snapshot: renames and deletes reach every task and session using the tag. */
export function optimisticTag(call: TagCall) {
  return (store: OptimisticLocalStore): void => {
    if (call.kind === 'create') return;
    const snap = localSnapshot(store);
    if (!snap) return;
    const cur = snap.tags.find((g) => g._id === call.id);
    if (!cur) return;
    const to = call.kind === 'update' && call.name?.trim() ? call.name.trim().toLowerCase() : cur.name;
    const swap = (names: string[]) => (call.kind === 'remove' ? names.filter((n) => n !== cur.name) : [...new Set(names.map((n) => (n === cur.name ? to : n)))]);
    const tags =
      call.kind === 'remove'
        ? snap.tags.filter((g) => g._id !== cur._id)
        : snap.tags.map((g) => (g._id === cur._id ? { ...g, name: to, color: call.color ?? g.color, order: call.order ?? g.order } : g)).sort((a, b) => a.order - b.order);
    const tasks = snap.tasks.map((t) => (t.tags.includes(cur.name) ? { ...t, tags: swap(t.tags) } : t));
    const sessions = snap.sessions.map((s) => (s.tag === cur.name ? { ...s, tag: call.kind === 'remove' ? undefined : to } : s));
    writeSnapshot(store, snap, { ...snap, tags, tasks, sessions });
  };
}
