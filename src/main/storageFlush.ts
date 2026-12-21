// Chromium keeps a page's localStorage writes in memory and puts them on disk up to 5 s later, so yoji quitting, crashing
// or being killed in that gap brings the older value back on the next launch. A page that has just stored something the
// person chose (a split's ratio) asks for it to go to disk now. Asks closer together than FLUSH_GAP (arrow keys held on
// the divider) share one more flush at the end of the gap, so the newest value still lands.
import type { Session } from 'electron';

export const FLUSH_GAP = 250;

export function storageFlusher(now: () => number = Date.now, later: (fn: () => void, ms: number) => unknown = setTimeout): (s: Session) => void {
  const last = new WeakMap<Session, number>(), queued = new WeakSet<Session>();
  const flush = (s: Session) => {
    last.set(s, now());
    s.flushStorageData();
  };
  return (s) => {
    if (queued.has(s)) return;
    const wait = (last.get(s) ?? -Infinity) + FLUSH_GAP - now();
    if (wait <= 0) return flush(s);
    queued.add(s);
    later(() => {
      queued.delete(s);
      flush(s);
    }, wait);
  };
}
