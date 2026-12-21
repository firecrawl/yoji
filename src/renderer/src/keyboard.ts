// The mockup's keyboard map, plus closing the session popover on outside clicks.
import { accountAt, switchTo } from './accounts';
import { getModel } from './data';
import {
  openProject,
  addToBlock,
  openAgents,
  delSel,
  goPage,
  goToday,
  moveSel,
  openCmdk,
  openQuick,
  openSel,
  pick,
  renameSel,
  renameSubtask,
  removeFromCalendar,
  shiftView,
  showKeys,
  toggleLayout,
  togglePick,
  extendPick,
  clearPicks,
  pickAll,
  copyId,
  boardStep,
  openFilters,
  setCalView,
  undo,
  pickSubtaskDate,
  pickSubtaskStatus,
  pickSubtaskOwner,
} from './actions';
import { closeTop, getUI, layerOpen, openSettings, pushLayer, setUI, toggleFlight, toggleSidebar, topLayer } from './store';
import { openTab } from './Tabs';
import { leaveTask } from './TaskSubtasks';
import { agentToggled } from './agentDismiss';
import { focusReturning } from './focusReturn';
import { inTextField } from './textField';
import { accountKeyDown, primaryDown } from './platform';

let gPending = 0;

const HOVER_KEYS = new Set(['s', 'p', 'P', 'l', 'h', 'D', 'E', 'd', 'r', 'a', 'x', 'o', 'Enter', 'Backspace', 'Delete']);

/** A single-key command acts on the task or session under the pointer. */
function targetHovered() {
  const hovered = [...document.querySelectorAll('[data-task]:hover, [data-block]:hover')];
  const el = hovered[hovered.length - 1] as HTMLElement | undefined;
  if (!el) return;
  const sel = el.dataset.task ? { kind: 'task' as const, id: el.dataset.task } : el.dataset.block ? { kind: 'block' as const, id: el.dataset.block } : null;
  const cur = getUI().sel;
  if (sel && (cur?.kind !== sel.kind || cur.id !== sel.id)) setUI({ sel });
}

/** Something on the calendar owns ← and →: a popover, menu or event editor, a Google event's popover, the hover card holding focus, or a drag. */
function calendarBusy(): boolean {
  const ui = getUI();
  return layerOpen() || !!ui.moving || !!ui.lift || !!ui.ghost || !!ui.pill || !!document.querySelector('.xev-pop, #cal-card:focus-within');
}

function onKeyDown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return;
  const k = e.key, mod = e.metaKey || e.ctrlKey;
  const inField = inTextField(e.target);
  if (mod && k.toLowerCase() === 'k') {
    e.preventDefault();
    if (getUI().layers.some((l) => l.kind === 'modal')) closeTop();
    openCmdk();
    return;
  }
  if (mod && !e.shiftKey && k.toLowerCase() === 'j') {
    e.preventDefault();
    if (getUI().layers.some((l) => l.kind === 'modal')) closeTop();
    setUI(agentToggled);
    return;
  }
  if (mod && !e.shiftKey && !e.altKey && k === '\\') {
    e.preventDefault();
    toggleSidebar();
    return;
  }
  if (mod && e.shiftKey && !e.altKey && e.code === 'Backslash') {
    e.preventDefault();
    toggleFlight();
    return;
  }
  if (primaryDown(e) && k === ',') {
    e.preventDefault();
    openSettings();
    return;
  }
  if (k === 'Escape') {
    e.preventDefault();
    if (layerOpen()) {
      closeTop();
      return;
    }
    const ui = getUI();
    if (inField) {
      (e.target as HTMLElement).blur();
      return;
    }
    if (ui.picked.length) return clearPicks();
    if (ui.page === 'task') return leaveTask();
    if (ui.page === 'home' && ui.homeOpen) return setUI({ homeOpen: null });
    if (ui.sel) setUI({ sel: null });
    return;
  }
  const top = topLayer();
  if (top && top.kind === 'modal') return;
  if (inField) return;
  if (mod && !e.shiftKey && k.toLowerCase() === 'z') {
    e.preventDefault();
    undo();
    return;
  }
  if (getUI().page === 'settings') return;
  if (e.shiftKey && !mod && !e.altKey && /^Digit[1-9]$/.test(e.code)) {
    const p = getModel().projects[Number(e.code.slice(5)) - 1];
    if (p) {
      e.preventDefault();
      openProject(p._id);
    }
    return;
  }
  if (k === 'r' && !mod) {
    const sub = [...document.querySelectorAll<HTMLElement>('[data-subtask]:hover')].at(-1)?.dataset.subtask;
    if (sub) {
      e.preventDefault();
      const at = sub.lastIndexOf(':');
      return renameSubtask(sub.slice(0, at), Number(sub.slice(at + 1)));
    }
  }
  if (HOVER_KEYS.has(k) && !getUI().picked.length) targetHovered();
  if (k === ' ' && !mod) {
    e.preventDefault();
    if (!e.repeat) {
      targetHovered();
      const sel = getUI().sel;
      if (sel?.kind === 'task' && getUI().page === 'tasks') setUI({ peek: sel.id });
    }
    return;
  }
  if (mod && k.toLowerCase() === 'a' && getUI().page === 'tasks') {
    e.preventDefault();
    pickAll();
    return;
  }
  if (mod && k === '.') {
    e.preventDefault();
    copyId(e.shiftKey);
    return;
  }
  if ((k === 'ArrowUp' || k === 'ArrowDown') && e.shiftKey && !mod && !e.altKey && getUI().page === 'tasks') {
    e.preventDefault();
    extendPick(k === 'ArrowUp' ? -1 : 1);
    return;
  }
  if ((k === 'ArrowLeft' || k === 'ArrowRight') && !mod && boardStep(k === 'ArrowLeft' ? -1 : 1, e.shiftKey)) {
    e.preventDefault();
    return;
  }
  if (mod && k.toLowerCase() === 'b') {
    e.preventDefault();
    toggleLayout();
    return;
  }
  if (mod && k === 'Backspace') {
    e.preventDefault();
    delSel();
    return;
  }
  if (mod || e.altKey) return;
  if (k === 'ArrowLeft' || k === 'ArrowRight') {
    if (getUI().page === 'cal' && calendarBusy()) return;
    e.preventDefault();
    shiftView(k === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if ((k === 'Backspace' || k === 'Delete') && getUI().page === 'cal' && !e.shiftKey) {
    e.preventDefault();
    if (!e.repeat) removeFromCalendar();
    return;
  }
  if (gPending && Date.now() - gPending < 1200) {
    gPending = 0;
    if (k === 't') {
      e.preventDefault();
      setUI({ tag: null });
      goPage('tasks');
      return;
    }
    if (k === 'c') {
      e.preventDefault();
      goPage('cal');
      return;
    }
    if (k === 'i') {
      e.preventDefault();
      openTab({ kind: 'inbox' });
      return;
    }
    if (k === 'a') {
      e.preventDefault();
      openAgents();
      return;
    }
  }
  if (k === 'g') {
    gPending = Date.now();
    return;
  }
  if (k === 'f' || k === 'F') {
    e.preventDefault();
    if (e.repeat) return;
    if (e.shiftKey) openFilters();
    else toggleFlight();
    return;
  }
  const map: Record<string, () => void> = {
    n: () => openQuick(),
    i: () => openTab({ kind: 'inbox' }),
    c: () => goPage('cal'),
    j: () => moveSel(1),
    k: () => moveSel(-1),
    ArrowDown: () => moveSel(1),
    ArrowUp: () => moveSel(-1),
    Enter: openSel,
    s: () => {
      const sub = [...document.querySelectorAll<HTMLElement>('[data-subtask]:hover')].pop()?.dataset.subtask;
      if (!sub || getUI().picked.length) return pick('status');
      const at = sub.lastIndexOf(':');
      pickSubtaskStatus(sub.slice(0, at), Number(sub.slice(at + 1)));
    },
    p: () => pick('prio'),
    l: () => pick('tags'),
    h: () => pick('when'),
    D: () => {
      const sub = [...document.querySelectorAll<HTMLElement>('[data-subtask]:hover')].pop()?.dataset.subtask;
      if (!sub || getUI().picked.length) return pick('when');
      const [id, i] = sub.split(':');
      pickSubtaskDate(id, Number(i));
    },
    P: () => pick('project'),
    o: () => {
      const sub = [...document.querySelectorAll<HTMLElement>('[data-subtask]:hover')].pop()?.dataset.subtask;
      if (getUI().picked.length) return pick('owner');
      if (!sub) return getUI().sel?.kind === 'task' ? pick('owner') : undefined;
      const at = sub.lastIndexOf(':');
      pickSubtaskOwner(sub.slice(0, at), Number(sub.slice(at + 1)));
    },
    d: () => (document.querySelectorAll('[data-task]:hover, [data-block]:hover').length ? undefined : getUI().page === 'cal' ? setCalView('day') : openTab({ kind: 'documents' })),
    r: renameSel,
    t: () => {
      if (getUI().page === 'cal') return goToday();
      setUI({ tag: null });
      goPage('tasks');
    },
    a: () => (getUI().page === 'cal' && getUI().sel?.kind === 'block' ? addToBlock() : openAgents()),
    w: () => setCalView('week'),
    m: () => setCalView('month'),
    x: () => {
      const el = [...document.querySelectorAll<HTMLElement>('[data-subtask]:hover, [data-task]:hover')].pop();
      togglePick(el?.dataset.subtask ?? el?.dataset.task);
    },
    '?': showKeys,
  };
  const f = map[k];
  if (f) {
    e.preventDefault();
    f();
  }
}

function onPointerDown(e: PointerEvent) {
  const top = topLayer();
  if (!top || top.kind === 'modal') return;
  const t = e.target as Element;
  if (t.closest('.bpop, .dpop, .ctxm')) return;
  if (top.type === 'display' && t.closest('.dispbtn')) return;
  if (top.type === 'account' && t.closest('.side-me')) return;
  if (top.type === 'bpop' && t.closest(`.blk[data-block="${top.id}"]`)) return;
  if (top.type === 'prop' && top.el.contains(t)) return;
  if (top.type === 'ctx' && top.el?.contains(t)) return;
  closeTop();
}

function onKeyUp(e: KeyboardEvent) {
  if ((e.type === 'blur' || e.key === ' ') && getUI().peek) setUI({ peek: null });
}

function onContextMenu(e: MouseEvent) {
  const t = e.target as Element;
  if (t.closest('input,textarea,[contenteditable]')) return;
  const el = t.closest<HTMLElement>('[data-task], [data-block]');
  if (!el || el.closest('.pop')) return;
  e.preventDefault();
  while (topLayer()) closeTop();
  const sel = el.dataset.task ? { kind: 'task' as const, id: el.dataset.task } : { kind: 'block' as const, id: el.dataset.block! };
  setUI({ sel });
  pushLayer({ kind: 'popover', type: 'ctx', x: e.clientX, y: e.clientY });
}

/**
 * Focus rings show only after the keyboard moves focus. Chromium also rings a button you clicked as soon as any key
 * is pressed, so a hotkey would ring the item you clicked before; `.pointer` on the root, from the last click until a
 * key moves focus (Tab, the arrows in a menu, J/K in a list), keeps every ring off. The CSS gates rings on it.
 */
let keyMoved = false, quietFocus = false;

const inputMode = (e: Event): void => {
  const root = document.documentElement, key = e.type === 'keydown';
  root.dataset.input = key ? 'key' : 'pointer';
  if (!key) return void root.classList.add('pointer');
  if ((e as KeyboardEvent).key === 'Tab') root.classList.remove('pointer');
  keyMoved = true;
  setTimeout(() => (keyMoved = false));
};

const onFocusIn = (e: FocusEvent): void => {
  if (keyMoved && !quietFocus && !focusReturning() && !inTextField(e.target)) document.documentElement.classList.remove('pointer');
};

const NAVS = [
  ['.side', '.nav .ni.on'],
  ['.tabs-strip', '.tabs-select[aria-selected="true"]'],
] as const;

/**
 * A hotkey that switches section takes focus from the sidebar item or tab it left to the one it opened, so the old
 * one isn't left holding focus (and a ring). Focus anywhere else, such as a composer or a J/K list, is never moved.
 */
function followNav(e: KeyboardEvent): void {
  const from = e.target;
  if (!(from instanceof HTMLElement) || from !== document.activeElement) return;
  const nav = NAVS.find(([region]) => from.closest(region));
  const region = nav && from.closest(nav[0]);
  if (!nav || !region) return;
  const was = region.querySelector(nav[1]);
  requestAnimationFrame(() => {
    const now = region.querySelector<HTMLElement>(nav[1]);
    if (document.activeElement !== from || now === was) return;
    quietFocus = true;
    if (now) now.focus({ preventScroll: true });
    else from.blur();
    quietFocus = false;
  });
}

/** Once there are two accounts, ⌃1–⌃9 (Alt+1–9 on Windows and Linux) switch between them ahead of the tab shortcuts, which keep ⌘1–⌘9 (Ctrl+1–9). */
function accountKey(e: KeyboardEvent) {
  if (!accountKeyDown(e) || e.repeat || !/^Digit[1-9]$/.test(e.code)) return;
  const account = accountAt(Number(e.code.slice(5)));
  if (!account) return;
  e.preventDefault();
  e.stopPropagation();
  void switchTo(account.id);
}

export function installKeyboard(): () => void {
  globalThis.addEventListener?.('keydown', accountKey as unknown as EventListener, true);
  document.addEventListener('keydown', inputMode, true);
  document.addEventListener('pointerdown', inputMode, true);
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('keydown', followNav, true);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('keyup', onKeyUp);
  globalThis.addEventListener?.('blur', onKeyUp as unknown as EventListener);
  document.addEventListener('pointerdown', onPointerDown, true);
  return () => {
    globalThis.removeEventListener?.('keydown', accountKey as unknown as EventListener, true);
    document.removeEventListener('keydown', inputMode, true);
    document.removeEventListener('pointerdown', inputMode, true);
    document.removeEventListener('focusin', onFocusIn, true);
    document.removeEventListener('keydown', followNav, true);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('contextmenu', onContextMenu);
    document.removeEventListener('keyup', onKeyUp);
    globalThis.removeEventListener?.('blur', onKeyUp as unknown as EventListener);
    document.removeEventListener('pointerdown', onPointerDown, true);
  };
}
