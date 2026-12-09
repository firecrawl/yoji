import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentAutosave, type SavedDocument } from './documentAutosave';

const initial = { title: 'Notes', content: 'original' };
const deferred = () => {
  let resolve!: (value: SavedDocument) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<SavedDocument>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

afterEach(() => vi.useRealTimers());

describe('document autosave', () => {
  it('debounces edits and saves the most recent title and body together', async () => {
    vi.useFakeTimers();
    const persist = vi.fn().mockResolvedValue({ revision: 1, updatedAt: 100 });
    const save = new DocumentAutosave(initial, 0, persist, () => {});
    save.change({ ...initial, title: 'First' });
    await vi.advanceTimersByTimeAsync(400);
    save.change({ title: 'Second', content: 'latest' });
    await vi.advanceTimersByTimeAsync(699);
    expect(persist).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(persist).toHaveBeenCalledExactlyOnceWith({ title: 'Second', content: 'latest' }, 0);
    expect(save.state).toBe('saved');
    expect(save.dirty).toBe(false);
  });

  it('treats typing back to the saved version as saved, comparing the title and text rather than a copy of them', async () => {
    vi.useFakeTimers();
    const persist = vi.fn().mockResolvedValue({ revision: 1, updatedAt: 100 });
    const save = new DocumentAutosave(initial, 0, persist, () => {});
    save.change({ ...initial, content: 'original!' });
    expect(save.dirty).toBe(true);
    expect(save.state).toBe('pending');
    save.change({ title: 'Notes', content: ['orig', 'inal'].join('') });
    expect(save.dirty).toBe(false);
    expect(save.state).toBe('saved');
    await vi.advanceTimersByTimeAsync(1000);
    expect(persist).not.toHaveBeenCalled();
    save.change({ title: 'Notes ', content: 'original' });
    expect(save.dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(700);
    expect(persist).toHaveBeenCalledExactlyOnceWith({ title: 'Notes ', content: 'original' }, 0);
  });

  it('serializes in-flight saves and flushes changes typed while saving', async () => {
    const first = deferred(), second = deferred();
    const persist = vi.fn().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const save = new DocumentAutosave(initial, 4, persist, () => {});
    save.change({ ...initial, content: 'first' });
    const a = save.flush();
    await Promise.resolve();
    save.change({ ...initial, content: 'second' });
    const b = save.flush();
    expect(persist).toHaveBeenCalledTimes(1);
    first.resolve({ revision: 5, updatedAt: 100 });
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(2));
    expect(persist).toHaveBeenLastCalledWith({ ...initial, content: 'second' }, 5);
    second.resolve({ revision: 6, updatedAt: 101 });
    expect(await a).toBe(true);
    expect(await b).toBe(true);
    expect(save.revision).toBe(6);
    expect(save.dirty).toBe(false);
    save.dispose();
  });

  it('keeps failed edits and revision intact, and retries explicitly', async () => {
    const persist = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ revision: 2, updatedAt: 10 });
    const save = new DocumentAutosave(initial, 1, persist, () => {});
    save.change({ ...initial, title: 'Do not lose me' });
    expect(await save.flush()).toBe(false);
    expect(save.state).toBe('error');
    expect(save.current.title).toBe('Do not lose me');
    expect(save.revision).toBe(1);
    expect(save.dirty).toBe(true);
    expect(save.acceptRemote({ ...initial, title: 'Other window' }, 2)).toBe(false);
    expect(await save.flush()).toBe(true);
    expect(save.state).toBe('saved');
    save.dispose();
  });

  it('reports synchronous validation errors without getting stuck saving', async () => {
    const save = new DocumentAutosave(initial, 0, () => { throw new Error('Too large'); }, () => {});
    save.change({ ...initial, content: 'changed' });
    expect(await save.flush()).toBe(false);
    expect(save.state).toBe('error');
    expect(save.dirty).toBe(true);
    save.dispose();
  });

  it('adopts remote updates only when clean, and supports explicit discard', async () => {
    vi.useFakeTimers();
    const persist = vi.fn();
    const save = new DocumentAutosave(initial, 0, persist, () => {});
    expect(save.acceptRemote({ ...initial, title: 'Remote' }, 1)).toBe(true);
    save.change({ ...initial, content: 'unsaved' });
    expect(save.acceptRemote(initial, 2)).toBe(false);
    expect(save.reset({ ...initial, title: 'Latest' }, 2)).toBe(true);
    await vi.runAllTimersAsync();
    expect(persist).not.toHaveBeenCalled();
    expect(save.current.title).toBe('Latest');
    expect(save.revision).toBe(2);
    expect(save.dirty).toBe(false);
  });

  it('does not reset or replace state during an in-flight write', async () => {
    const pending = deferred();
    const save = new DocumentAutosave(initial, 0, () => pending.promise, () => {});
    save.change({ ...initial, content: 'unsaved' });
    const writing = save.flush();
    expect(save.reset(initial, 5)).toBe(false);
    expect(save.acceptRemote(initial, 5)).toBe(false);
    pending.resolve({ revision: 1, updatedAt: 10 });
    expect(await writing).toBe(true);
    save.dispose();
  });

  describe('another device saving the same document', () => {
    const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
    const body = (...texts: string[]) => JSON.stringify({ type: 'doc', content: texts.map(p) });
    const v1 = { title: 'Notes', content: body('one', 'two', 'three') };
    const conflict = () => new Error('[CONVEX M] Uncaught ConvexError: This document changed in another window. Save a copy or reload the latest version.');

    it('shows a newer version as it is while nothing is unsaved, and ignores the echo of its own save', async () => {
      const persist = vi.fn().mockResolvedValue({ revision: 4, updatedAt: 1 });
      const save = new DocumentAutosave(v1, 3, persist, () => {});
      const theirs = { ...v1, content: body('one', 'two', 'three', 'four') };
      expect(save.receiveRemote(theirs, 4)).toEqual({ draft: theirs, kept: 0 });
      expect(save.receiveRemote(theirs, 4)).toBeNull();
      expect(save.dirty).toBe(false);
      expect(persist).not.toHaveBeenCalled();
    });

    it('merges a newer version into unsaved edits and saves the result on top of it', async () => {
      const persist = vi.fn().mockResolvedValue({ revision: 6, updatedAt: 1 });
      const save = new DocumentAutosave(v1, 3, persist, () => {});
      save.change({ ...v1, content: body('one', 'two (mac)', 'three') });
      const shown = save.receiveRemote({ ...v1, content: body('one', 'two', 'three (phone)') }, 5);
      expect(shown?.draft.content).toBe(body('one', 'two (mac)', 'three (phone)'));
      await vi.waitFor(() => expect(persist).toHaveBeenCalledWith({ ...v1, content: body('one', 'two (mac)', 'three (phone)') }, 5));
      await vi.waitFor(() => expect(save.state).toBe('saved'));
      expect(save.revision).toBe(6);
    });

    it('when its save loses the race, merges with the version that won and saves again', async () => {
      const first = deferred();
      const persist = vi.fn().mockImplementationOnce(() => first.promise).mockResolvedValueOnce({ revision: 6, updatedAt: 2 });
      const shown: string[] = [];
      const save = new DocumentAutosave(v1, 3, persist, () => {});
      save.onRemote = (draft) => shown.push(draft.content);
      save.change({ ...v1, content: body('one (mac)', 'two', 'three') });
      const writing = save.flush();
      await Promise.resolve();
      expect(save.receiveRemote({ ...v1, content: body('one', 'two', 'three (phone)') }, 5)).toBeNull();
      first.reject(conflict());
      expect(await writing).toBe(true);
      expect(shown).toEqual([body('one (mac)', 'two', 'three (phone)')]);
      expect(persist).toHaveBeenLastCalledWith({ ...v1, content: body('one (mac)', 'two', 'three (phone)') }, 5);
      expect(save.state).toBe('saved');
      expect(save.error).toBeNull();
    });

    it('waits quietly for the winning version when the conflict lands first', async () => {
      const persist = vi.fn().mockRejectedValueOnce(conflict()).mockResolvedValueOnce({ revision: 6, updatedAt: 2 });
      const save = new DocumentAutosave(v1, 3, persist, () => {});
      save.change({ ...v1, content: body('one (mac)', 'two', 'three') });
      expect(await save.flush()).toBe(false);
      expect(save.state).toBe('pending');
      expect(save.error).toBeNull();
      save.receiveRemote({ ...v1, content: body('one', 'two', 'three (phone)') }, 5);
      await vi.waitFor(() => expect(save.state).toBe('saved'));
      expect(persist).toHaveBeenLastCalledWith({ ...v1, content: body('one (mac)', 'two', 'three (phone)') }, 5);
      save.dispose();
    });

    it('shows the conflict if the other version never arrives', async () => {
      vi.useFakeTimers();
      const save = new DocumentAutosave(v1, 3, vi.fn().mockRejectedValue(conflict()), () => {});
      save.change({ ...v1, title: 'Mine' });
      await save.flush();
      expect(save.state).toBe('pending');
      await vi.advanceTimersByTimeAsync(4000);
      expect(save.state).toBe('error');
      expect(save.current.title).toBe('Mine');
    });

    it('takes its own save of a recovered draft as the base, without merging it into what was typed since', async () => {
      const persist = vi.fn().mockResolvedValue({ revision: 5, updatedAt: 1 });
      const recovered = { ...v1, content: body('one', 'two P', 'three') };
      const save = new DocumentAutosave(v1, 3, persist, () => {}, 700, recovered);
      save.change({ ...v1, content: body('one', 'two PQ', 'three') });
      expect(save.receiveRemote({ ...recovered, title: 'Notes ' }, 4)).toBeNull();
      expect(save.current.content).toBe(body('one', 'two PQ', 'three'));
      await vi.waitFor(() => expect(persist).toHaveBeenCalledExactlyOnceWith({ ...v1, content: body('one', 'two PQ', 'three') }, 4));
      await vi.waitFor(() => expect(save.state).toBe('saved'));
    });

    it('still merges another device’s version into a recovered draft', () => {
      const save = new DocumentAutosave(v1, 3, vi.fn().mockResolvedValue({ revision: 6, updatedAt: 1 }), () => {}, 700, { ...v1, content: body('one', 'two (mac)', 'three') });
      expect(save.receiveRemote({ ...v1, content: body('one', 'two', 'three (phone)') }, 4)?.draft.content).toBe(body('one', 'two (mac)', 'three (phone)'));
      save.dispose();
    });

    it('merges a recovered draft whose starting version is unknown without dropping either side', () => {
      const save = new DocumentAutosave(null, 2, vi.fn().mockResolvedValue({ revision: 6, updatedAt: 1 }), () => {}, 700, { ...v1, content: body('one', 'mac', 'three') });
      expect(save.dirty).toBe(true);
      expect(save.receiveRemote({ ...v1, content: body('one', 'phone', 'three') }, 5)?.draft.content).toBe(body('one', 'phone', 'mac', 'three'));
      save.dispose();
    });
  });
});
