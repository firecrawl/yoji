// A task page draws where it settles on its first frame. Activity's timeline comes from its own query: before, the comment
// box drew right under the heading on a task's first open and jumped down when the timeline arrived a round trip later.
// Now a loaded Activity (live, warmed before the open, or kept from an earlier open) is on the first render, and an
// Activity not loaded yet shows only its heading. A description's pictures carry their size, so the text under them
// doesn't move when they load.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getSchema } from '@tiptap/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Task } from '../../shared/types';
import { getClient, getModel, useModel } from './data';
import { documentExtensions } from './documentEditor';
import { rememberImageSize, resetImageSizes } from './imageSizes';
import { TaskActivity } from './TaskActivity';
import { warmTask } from './taskWarmup';

vi.mock('./data', () => ({ errorText: String, getClient: vi.fn(), getModel: vi.fn(), useModel: vi.fn() }));
vi.mock('./config', async (original) => ({ ...(await original<typeof import('./config')>()), useConfig: () => null }));
vi.mock('./uploads', async (original) => ({ ...(await original<typeof import('./uploads')>()), useUploads: () => ({ list: [], previews: {}, add: vi.fn(), remove: vi.fn(), retry: vi.fn(), set: vi.fn() }) }));
vi.mock('./paneDrop', async (original) => ({ ...(await original<typeof import('./paneDrop')>()), useFileDropTarget: () => false }));
vi.mock('./store', async (original) => ({ ...(await original<typeof import('./store')>()), useUI: () => ({ profile: { name: 'Mara' } }) }));

const task: Task = { _id: 'task1', _creationTime: 1, num: 7, title: 'Pricing page', notes: '', status: 'todo', priority: 0, tags: [], length: 60, link: '', checklist: [], createdAt: 1, updatedAt: 1 };
const data = {
  events: [{ kind: 'status', at: 2, actor: 'you', from: 'backlog', to: 'todo' }],
  comments: [{ id: 'c1', at: 3, text: 'Checked the analytics.', files: [] }],
};

/** A Convex client whose local results are `local`, and whose subscriptions answer with `answer` when it's set. */
function client(local: () => unknown, answer?: unknown) {
  return {
    watchQuery: () => ({
      localQueryResult: local,
      onUpdate: (cb: () => void) => {
        if (answer !== undefined) cb();
        return () => undefined;
      },
    }),
  };
}

const page = () => renderToStaticMarkup(createElement(TaskActivity, { task }));

beforeEach(() => {
  vi.clearAllMocks();
  const m = new Model({ tasks: [task], sessions: [], tags: [], nextNum: 8 });
  vi.mocked(useModel).mockReturnValue(m);
  vi.mocked(getModel).mockReturnValue(m);
});

describe('a task page on its first frame', () => {
  it('shows only the Activity heading until its timeline has loaded, so the comment box never draws above where it ends up', () => {
    vi.mocked(getClient).mockReturnValue(client(() => undefined) as never);
    const html = page();
    expect(html).toContain('Activity</h2>');
    expect(html).not.toContain('tl-box');
    expect(html).not.toContain('tl-list');
  });

  it('draws an Activity this window already has, timeline and comment box, on the first render', () => {
    vi.mocked(getClient).mockReturnValue(client(() => data) as never);
    const html = page();
    expect(html).toContain('Checked the analytics.');
    expect(html.indexOf('tl-list')).toBeGreaterThan(-1);
    expect(html.indexOf('tl-box main')).toBeGreaterThan(html.indexOf('Checked the analytics.'));
  });

  it('draws the Activity of a task warmed before it opened, after the warm-up subscription has ended', () => {
    let live: unknown = data;
    vi.mocked(getClient).mockReturnValue(client(() => live, data) as never);
    warmTask(task._id);
    live = undefined;
    const html = page();
    expect(html).toContain('Checked the analytics.');
    expect(html).toContain('tl-box main');
  });
});

describe('a description picture', () => {
  const toDOM = (attrs: Record<string, unknown>) => {
    const schema = getSchema(documentExtensions(() => undefined));
    return schema.nodes.image!.spec.toDOM!(schema.nodes.image!.create(attrs)) as unknown as [string, Record<string, unknown>];
  };

  beforeEach(() => resetImageSizes());

  it('keeps the size it was added with', () => {
    expect(toDOM({ src: 'https://x.convex.cloud/api/storage/a', width: 1600, height: 1000 })[1]).toMatchObject({ width: 1600, height: 1000 });
  });

  it('takes the size this Mac saw it at when the document has none, so its space is held before it loads', () => {
    rememberImageSize('https://x.convex.cloud/api/storage/b', 2560, 1600);
    expect(toDOM({ src: 'https://x.convex.cloud/api/storage/b' })[1]).toMatchObject({ width: 2560, height: 1600 });
    expect(toDOM({ src: 'https://x.convex.cloud/api/storage/c' })[1].width).toBeFalsy();
  });
});
