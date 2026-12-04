// The server half of "every task is in a project" (src/shared/projects.ts): whatever a client or the server itself
// writes, a task leaves here with a project that exists.
import { DEVICE_LANGUAGE_PREF, isLang, LANGUAGE_PREF, translator } from '../src/shared/i18n';
import { DEFAULT_PROJECT_PREF, newTaskProject } from '../src/shared/projects';
import { TAG_COLORS } from '../src/shared/edits';
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';

const pref = async (ctx: QueryCtx, name: string): Promise<string | undefined> =>
  (await ctx.db.query('prefs').withIndex('by_name', (q) => q.eq('name', name)).unique())?.value;

/** Your default project, else the first; undefined when there are none. `exclude` is a project on its way out. */
export async function defaultProject(ctx: QueryCtx, exclude?: string): Promise<string | undefined> {
  const projects = (await ctx.db.query('projects').collect()).filter((p) => p._id !== exclude);
  return newTaskProject(projects, null, await pref(ctx, DEFAULT_PROJECT_PREF));
}

export async function isProject(ctx: QueryCtx, id: string | undefined): Promise<boolean> {
  const pid = id ? ctx.db.normalizeId('projects', id) : null;
  return !!(pid && (await ctx.db.get(pid)));
}

/** defaultProject, or with no project at all a new one named in your language, so a task always has somewhere to go. */
export async function projectForTask(ctx: MutationCtx): Promise<string> {
  const id = await defaultProject(ctx);
  if (id) return id;
  const picked = await pref(ctx, LANGUAGE_PREF), device = await pref(ctx, DEVICE_LANGUAGE_PREF);
  const lang = isLang(picked) ? picked : isLang(device) ? device : 'en';
  return ctx.db.insert('projects', { name: translator(lang)('tasks.project.defaultName'), color: TAG_COLORS[0]!, order: 0, createdAt: Date.now() });
}

/** A task as it may be written: its own project when that exists, else projectForTask. */
export async function withProject<T extends { project?: string }>(ctx: MutationCtx, task: T): Promise<T> {
  return (await isProject(ctx, task.project)) ? task : { ...task, project: await projectForTask(ctx) };
}

/**
 * Once after this rule shipped: puts every task without a project that exists into your default project. Running
 * it again finds nothing to move. Returns how many tasks it moved.
 */
export async function backfillTaskProjects(ctx: MutationCtx): Promise<number> {
  let moved = 0;
  for (const t of await ctx.db.query('tasks').collect()) {
    if (await isProject(ctx, t.project)) continue;
    await ctx.db.patch(t._id, { project: await projectForTask(ctx) });
    moved++;
  }
  return moved;
}

/** The backfill, run once on a deployment after this rule ships: \`npx convex run taskProject:backfill\`. */
export const backfill = internalMutation({ args: {}, handler: (ctx): Promise<number> => backfillTaskProjects(ctx) });

/** How many tasks the backfill would move, without moving them. */
export const unfiled = internalQuery({
  args: {},
  handler: async (ctx): Promise<number> => {
    let n = 0;
    for (const t of await ctx.db.query('tasks').collect()) if (!(await isProject(ctx, t.project))) n++;
    return n;
  },
});
