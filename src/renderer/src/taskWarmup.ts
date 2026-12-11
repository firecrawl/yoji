// Gets a task's page ready before it opens, so the page draws where it settles on its first frame: the task's Activity
// (its changes and comments, which come from their own query), the size of each picture in its description, and the
// page's code. It starts when a task is about to open: the pointer resting on or pressing anything showing a task, a
// task selected in a list or highlighted in search, and the tasks before and after the open one.
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../../convex/_generated/api';
import { notesDocument } from '../../shared/documentContent';
import { getClient, getModel } from './data';
import { taskActivityModule, taskNotesModule } from './editorModules';
import { learnImageSize } from './imageSizes';

export type ActivityData = FunctionReturnType<typeof api.taskActivity.list>;

/** How many tasks' Activity stays in memory once their page closes, for going back to them. */
const KEEP = 200;
/** How long a warmed task's Activity stays subscribed when its page doesn't open. */
const HOLD_MS = 15_000;
/** How long the pointer rests on a task before it warms. */
export const INTENT_MS = 60;

type Client = NonNullable<ReturnType<typeof getClient>>;
const kept = new WeakMap<Client, Map<string, ActivityData>>();
const held = new Map<string, { client: Client; stop: () => void; timer: ReturnType<typeof setTimeout> }>();

const keptFor = (client: Client): Map<string, ActivityData> => {
  let m = kept.get(client);
  if (!m) kept.set(client, (m = new Map()));
  return m;
};

/** The task's Activity as last seen, or undefined when this window hasn't loaded it. */
export function cachedActivity(task: string): ActivityData | undefined {
  const client = getClient();
  if (!client) return undefined;
  try {
    const live = client.watchQuery(api.taskActivity.list, { task }).localQueryResult();
    if (live !== undefined) return live;
  } catch {
    /* falls back to the kept copy */
  }
  return kept.get(client)?.get(task);
}

/** Keeps the task's Activity for its next open. */
export function keepActivity(task: string, data: ActivityData): void {
  const client = getClient();
  if (!client) return;
  const m = keptFor(client);
  m.delete(task);
  m.set(task, data);
  while (m.size > KEEP) m.delete(m.keys().next().value!);
}

function pictures(notes: string): string[] {
  if (!notes.includes('"image"')) return [];
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: string; attrs?: { src?: unknown; width?: unknown; height?: unknown }; content?: unknown[] };
    if (n.type === 'image' && typeof n.attrs?.src === 'string' && !(Number(n.attrs.width) > 0 && Number(n.attrs.height) > 0)) out.push(n.attrs.src);
    n.content?.forEach(walk);
  };
  walk(notesDocument(notes));
  return out;
}

/** Starts loading what the task's page needs. Cheap to call again: a task already warming only stays warm longer. */
export function warmTask(id: string): void {
  void taskActivityModule.preload();
  void taskNotesModule.preload();
  const client = getClient();
  const task = getModel().task(id);
  if (!client || !task) return;
  for (const src of pictures(task.notes)) learnImageSize(src);
  const on = held.get(id);
  if (on && on.client === client) {
    clearTimeout(on.timer);
    on.timer = setTimeout(() => release(id), HOLD_MS);
    return;
  }
  on?.stop();
  const watch = client.watchQuery(api.taskActivity.list, { task: id });
  const stop = watch.onUpdate(() => {
    try {
      const data = watch.localQueryResult();
      if (data !== undefined) keepActivity(id, data);
    } catch {
      /* the page shows the error itself */
    }
  });
  held.set(id, { client, stop, timer: setTimeout(() => release(id), HOLD_MS) });
}

function release(id: string): void {
  const on = held.get(id);
  if (!on) return;
  held.delete(id);
  on.stop();
}

/** Warms a task when the pointer rests on, or presses, anything carrying its data-task. Returns the stop function. */
export function watchTaskIntent(root: Document = document): () => void {
  let at: string | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  const taskOf = (e: Event) => (e.target instanceof Element ? e.target.closest('[data-task]')?.getAttribute('data-task') ?? null : null);
  const over = (e: Event) => {
    const id = taskOf(e);
    if (id === at) return;
    at = id;
    clearTimeout(timer);
    if (id) timer = setTimeout(() => warmTask(id), INTENT_MS);
  };
  const down = (e: Event) => {
    const id = taskOf(e);
    if (id) warmTask(id);
  };
  root.addEventListener('pointerover', over, true);
  root.addEventListener('pointerdown', down, true);
  return () => {
    clearTimeout(timer);
    root.removeEventListener('pointerover', over, true);
    root.removeEventListener('pointerdown', down, true);
  };
}
