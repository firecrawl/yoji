// The keyboard side of a right-click menu: the hint a key press matches, and the arrow step through its items.

export interface KeyPress {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** A key press written as the menu writes its hints: ⌘ for Command or Ctrl, ⇧ for Shift on a letter, then the key, so ⇧D or ⌘⌫. Null for keys no hint names. */
export function comboOf(e: KeyPress): string | null {
  if (e.altKey) return null;
  const k = e.key === 'Backspace' || e.key === 'Delete' ? '⌫' : e.key.length === 1 && e.key !== ' ' ? e.key.toUpperCase() : null;
  if (!k) return null;
  return (e.metaKey || e.ctrlKey ? '⌘' : '') + (e.shiftKey && /^[A-Z]$/.test(k) ? '⇧' : '') + k;
}

/** The first item whose hint is exactly this press, or -1. A two-key hint like S then D never matches one press. */
export const itemFor = (items: readonly { keys?: string[] }[], combo: string | null): number => (combo ? items.findIndex((it) => !!it.keys?.length && it.keys.join('') === combo) : -1);

/** ↑ or ↓ from `at` through `n` items, wrapping; from nothing, ↓ lands on the first and ↑ on the last. */
export function stepIndex(at: number, d: 1 | -1, n: number): number {
  if (n <= 0) return -1;
  if (at < 0 || at >= n) return d > 0 ? 0 : n - 1;
  return (at + d + n) % n;
}
