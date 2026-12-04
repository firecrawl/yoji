// Every task is in a project. A new task goes in the project you're in, else your default project (Settings, stored
// in prefs under DEFAULT_PROJECT_PREF so the Mac, the phone and the server agree), else the first project. The
// server fills in the same way (convex/taskProject.ts), so no client can leave a task without one.
import type { Op } from './ops';

export const DEFAULT_PROJECT_PREF = 'defaultProject';

/** A stored default project: a project id, or '' for none picked (the first project then). */
export const validDefaultProject = (value: string): boolean => value === '' || /^[a-z0-9]{8,64}$/.test(value);

type Ordered = { _id: string; order: number };

/** The project a new task goes in: `here` (the project you're in), else `preferred` (your default), else the first. */
export function newTaskProject(projects: readonly Ordered[], here?: string | null, preferred?: string | null): string | undefined {
  const has = (id: string | null | undefined): id is string => !!id && projects.some((p) => p._id === id);
  if (has(here)) return here;
  if (has(preferred)) return preferred;
  return projects.reduce<Ordered | undefined>((first, p) => (!first || p.order < first.order ? p : first), undefined)?._id;
}

let preferredProject: string | undefined;
/** Your default project as this device last read it from the backend, for the ops it sends. */
export const setPreferredProject = (id: string | undefined): void => {
  preferredProject = id || undefined;
};
export const preferredProjectId = (): string | undefined => preferredProject;

/**
 * An op as a client sends it: a new task without a project, or an edit clearing one, gets newTaskProject, so what
 * the app draws at once is where the server puts it. Ops already naming a project are left as they are.
 */
export function withTaskProject(op: Op, projects: readonly Ordered[], here?: string | null, preferred: string | null | undefined = preferredProject): Op {
  const has = (id: string | null | undefined) => !!id && projects.some((p) => p._id === id);
  if (op.kind === 'createTask' && !has(op.task.project)) {
    const project = newTaskProject(projects, here, preferred);
    return project ? { ...op, task: { ...op.task, project } } : op;
  }
  if (op.kind === 'updateTask' && op.patch.project === null) {
    const project = newTaskProject(projects, here, preferred);
    return project ? { ...op, patch: { ...op.patch, project } } : op;
  }
  return op;
}
