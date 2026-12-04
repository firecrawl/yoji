import { afterEach, describe, expect, it } from 'vitest';
import { Model } from './model';
import { newTaskProject, preferredProjectId, setPreferredProject, validDefaultProject, withTaskProject } from './projects';
import { quickAddOperation, resolveQuickAdd } from './quickAdd';
import { typedTask } from './calendar';
import type { Op } from './ops';

const projects = [
  { _id: 'jnhome0000000000', order: 2, name: 'Home' },
  { _id: 'jnfirecrawl00000', order: 1, name: 'Firecrawl' },
  { _id: 'jnwriting0000000', order: 3, name: 'Writing' },
];
const [home, firecrawl, writing] = projects.map((p) => p._id) as [string, string, string];
const m = new Model({ tasks: [], sessions: [], tags: [], projects: projects as never, nextNum: 1 });
const created = (op: Op) => (op.kind === 'createTask' ? op.task.project : 'not a create');

afterEach(() => setPreferredProject(undefined));

describe('newTaskProject', () => {
  it('takes the project you’re in, else your default, else the first by order', () => {
    expect(newTaskProject(projects, home, writing)).toBe(home);
    expect(newTaskProject(projects, null, writing)).toBe(writing);
    expect(newTaskProject(projects, 'gone', 'gone too')).toBe(firecrawl);
    expect(newTaskProject([], null, writing)).toBeUndefined();
  });
});

describe('withTaskProject: every client create path sends a project', () => {
  it('fills Quick add on the Mac and the phone when no project was picked', () => {
    setPreferredProject(firecrawl);
    const op = quickAddOperation(resolveQuickAdd('Design new share image', m, {}, 'todo'), '');
    expect(op.task.project).toBeUndefined();
    expect(created(withTaskProject(op, m.projects))).toBe(firecrawl);
    expect(created(withTaskProject(op, m.projects, home))).toBe(home);
  });

  it('keeps a project Quick add picked', () => {
    const op = quickAddOperation(resolveQuickAdd('In writing', m, { project: writing }, 'todo'), '');
    expect(created(withTaskProject(op, m.projects, home, firecrawl))).toBe(writing);
  });

  it('fills a task typed into a calendar block, or made from a document line', () => {
    setPreferredProject(firecrawl);
    expect(created(withTaskProject({ kind: 'createTask', task: typedTask('Cut the teaser', m), sessionId: 's1' }, m.projects))).toBe(firecrawl);
    expect(created(withTaskProject({ kind: 'createTask', task: { title: 'From a doc', status: 'todo', priority: 0, tags: [], length: 60, notes: '', link: '' } }, m.projects))).toBe(firecrawl);
  });

  it('turns clearing a project into moving to the default, and leaves other ops alone', () => {
    const cleared = withTaskProject({ kind: 'updateTask', id: 't1', patch: { project: null } }, m.projects, null, writing);
    expect(cleared).toEqual({ kind: 'updateTask', id: 't1', patch: { project: writing } });
    const title: Op = { kind: 'updateTask', id: 't1', patch: { title: 'x' } };
    expect(withTaskProject(title, m.projects)).toBe(title);
  });

  it('leaves the op for the server to file when there is no project at all', () => {
    const op: Op = { kind: 'createTask', task: { title: 'First', status: 'todo', priority: 0, tags: [], length: 60, notes: '', link: '' } };
    expect(withTaskProject(op, [])).toBe(op);
  });
});

describe('the default project setting', () => {
  it('takes a project id or nothing', () => {
    expect(validDefaultProject('jn77h3ex658az24jpr1d2eb81d8g96ex')).toBe(true);
    expect(validDefaultProject('')).toBe(true);
    expect(validDefaultProject('Firecrawl!')).toBe(false);
  });

  it('is what this device last read', () => {
    setPreferredProject(writing);
    expect(preferredProjectId()).toBe(writing);
    setPreferredProject('');
    expect(preferredProjectId()).toBeUndefined();
  });
});
