import { describe, expect, it, vi } from 'vitest';
import type { Session } from 'electron';
import { FLUSH_GAP, storageFlusher } from './storageFlush';

function harness() {
  let t = 1000;
  const timers: { at: number; fn: () => void }[] = [];
  const flusher = storageFlusher(() => t, (fn, ms) => timers.push({ at: t + ms, fn }));
  const advance = (ms: number) => {
    t += ms;
    for (const timer of timers.splice(0).sort((a, b) => a.at - b.at)) if (timer.at <= t) timer.fn(); else timers.push(timer);
  };
  const session = () => ({ flushStorageData: vi.fn() }) as unknown as Session & { flushStorageData: ReturnType<typeof vi.fn> };
  return { flusher, advance, session, timers };
}

describe('storage flush', () => {
  it('puts a single ask on disk at once', () => {
    const { flusher, session } = harness(), s = session();
    flusher(s);
    expect(s.flushStorageData).toHaveBeenCalledTimes(1);
  });

  it('folds asks inside the gap into one more flush at its end, so the newest value still lands', () => {
    const { flusher, advance, session, timers } = harness(), s = session();
    flusher(s);
    advance(40);
    flusher(s);
    advance(40);
    flusher(s);
    expect(s.flushStorageData).toHaveBeenCalledTimes(1);
    expect(timers).toHaveLength(1);
    advance(FLUSH_GAP);
    expect(s.flushStorageData).toHaveBeenCalledTimes(2);
    advance(FLUSH_GAP);
    flusher(s);
    expect(s.flushStorageData).toHaveBeenCalledTimes(3);
  });

  it('keeps each window session apart', () => {
    const { flusher, session } = harness(), a = session(), b = session();
    flusher(a);
    flusher(b);
    expect(a.flushStorageData).toHaveBeenCalledTimes(1);
    expect(b.flushStorageData).toHaveBeenCalledTimes(1);
  });
});
