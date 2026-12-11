import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { ChecklistItem, Task } from '../../shared/types';
import { Detail } from './Detail';
import { useModel } from './data';
import { useUI } from './store';

vi.mock('./actions', () => ({ pick: vi.fn() }));
vi.mock('./data', () => ({ act: vi.fn(), errorText: vi.fn(), run: vi.fn(), uploadImage: vi.fn(), useModel: vi.fn() }));
vi.mock('./store', () => ({ setUI: vi.fn(), toast: vi.fn(), useUI: vi.fn() }));

function render(checklist: ChecklistItem[]) {
  const task: Task = {
    _id: 'task', _creationTime: 1, num: 12, title: 'Prepare release', notes: '', status: 'todo',
    priority: 0, tags: [], length: 60, link: '', checklist, createdAt: 1, updatedAt: 1,
  };
  vi.mocked(useModel).mockReturnValue(new Model({ tasks: [task], sessions: [], tags: [], nextNum: 13 }));
  vi.mocked(useUI).mockReturnValue({ detail: task._id, picked: [] as string[] } as ReturnType<typeof useUI>);
  return renderToStaticMarkup(createElement(Detail));
}

beforeEach(() => vi.clearAllMocks());

describe('subtask detail controls', () => {
  it('shows only a muted Add subtasks row for an empty checklist, under the paperclip', () => {
    const html = render([]);
    expect(html).toContain('aria-label="Subtasks"');
    expect(html).toMatch(/<button[^>]*class="tp-subs-add"[^>]*>.*<span>Add subtasks<\/span><\/button>/);
    expect(html).toMatch(/<button[^>]*class="tp-ib tp-clip"[^>]*aria-label="Attach files"/);
    expect(html).not.toContain('tp-subhead');
    expect(html).not.toContain('Checklist');
    expect(html).not.toContain('Add item');
    expect(html).not.toMatch(/sub-issue/i);
  });

  it('renders an accessible date picker for a legacy undated item', () => {
    const html = render([{ text: 'Review', done: false }]);
    expect(html).toMatch(/<button[^>]*aria-haspopup="menu"[^>]*aria-label="Status of subtask 1: Review, Todo"/);
    expect(html).toMatch(/<button[^>]*aria-label="Date for subtask 1: Review"[^>]*data-value=""/);
    expect(html).not.toContain('type="date"');
  });

  it('keeps a completed item date editable and shows its date', () => {
    const html = render([{ text: 'Review', done: true, date: '2026-10-14' }]);
    expect(html).toContain('aria-label="Status of subtask 1: Review, Done"');
    expect(html).toMatch(/<button[^>]*aria-label="Date for subtask 1: Review"[^>]*data-value="2026-10-14"/);
    expect(html).not.toContain('disabled');
  });

  it('lays the task out as a page with progress and a properties column', () => {
    const html = render([{ text: 'Draft', done: true }, { text: 'Ship', done: false }]);
    expect(html).toContain('class="view tp"');
    expect(html).toContain('>Tasks</button>');
    expect(html).toMatch(/class="tp-progress[^"]*"><svg[^>]*class="ring "[^>]*>.*?<\/svg>1\/2</);
    for (const label of ['Properties', 'Labels', 'Project']) expect(html).toContain(`<div class="tp-lab">${label}</div>`);
    expect(html).toContain('Add description…');
  });

  it('marks each property in the sidebar so its card opens under it', () => {
    const html = render([]);
    for (const kind of ['status', 'prio', 'when', 'link', 'owner', 'tags', 'project']) expect(html).toMatch(new RegExp(`<button[^>]*class="tp-prop[^>]*data-prop="${kind}" data-prop-for="task"`));
  });

  it('distinguishes date inputs for identically named subtasks', () => {
    const html = render([{ text: 'Review', done: false }, { text: 'Review', done: false }]);
    expect(html).toContain('aria-label="Date for subtask 1: Review"');
    expect(html).toContain('aria-label="Date for subtask 2: Review"');
  });
});
