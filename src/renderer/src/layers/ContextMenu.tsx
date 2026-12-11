// Right-click menu for tasks, subtasks and sessions, in the task list, board, calendar, sidebar and task page.
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { idOf, type Task } from '../../../shared/types';
import { addToBlock, copyId, delSel, duplicateTask, openBlockPop, pickedRows, pickMenu, removeFromCalendar, renameSel, renameSubtask, subtaskDateMenu, subtaskOwnerMenu, subtaskStatusMenu, toggleDone, type PickKind } from '../actions';
import { deleteSubtask, duplicateSubtask } from '../subtaskActions';
import { subtaskStatus } from '../../../shared/tasksModel';
import { getModel, useModel } from '../data';
import { I, OwnerFace, PrioIcon, StatusIcon, ProjectIcon } from '../icons';
import { closeTop, getUI, setUI, toast, useUI, type MenuItem, type Picker } from '../store';
import { keyCap } from '../platform';
import { inSubmenu, RowEnd, useSubmenu } from './Submenu';
import { comboOf, itemFor, stepIndex } from './menuKeys';
import { t as tr, type Translate } from '../../../shared/i18n';
import { useT } from '../../../shared/i18n/react';
import { Rich } from './SettingsLanguage';

interface Item {
  label: string;
  icon: ReactNode;
  keys?: string[];
  danger?: boolean;
  run?: () => void;
  /** A value item: its picker opens beside the menu on hover. */
  pick?: PickKind;
  /** An action item with choices of its own, opened beside the menu like a value item's picker. */
  more?: () => Picker | undefined;
}

/** A task's properties, in the order the menu lists them, each with its picker and its key. */
export const TASK_PROPERTIES: readonly { pick: PickKind; keys?: string[] }[] = [
  { pick: 'status', keys: ['S'] },
  { pick: 'prio', keys: ['P'] },
  { pick: 'owner', keys: ['O'] },
  { pick: 'when', keys: ['⇧', 'D'] },
  { pick: 'tags', keys: ['L'] },
  { pick: 'project', keys: ['⇧', 'P'] },
  { pick: 'link' },
];

/** A property's picker as this menu's submenu: letters type into its filter rather than pick. */
const typed = (p: Picker | undefined): Picker | undefined => (p && 'items' in p ? { ...p, letters: false } : p);

function copyText(text: string): void {
  void navigator.clipboard.writeText(text);
  toast(<Rich text={tr('tasks.toast.copied')} parts={{ text: <b>{text.length > 40 ? `${text.slice(0, 39)}…` : text}</b> }} />, false, 'success');
}

function copyMenu(task: Task): Picker {
  const copy = copyText;
  const opts: MenuItem[] = [
    { label: tr('tasks.menu.copyId'), icon: I.hash, keys: ['⌘', '.'], run: () => copy(idOf(task)) },
    { label: tr('tasks.menu.copyIdTitle'), icon: I.copy, keys: ['⌘', '⇧', '.'], run: () => copy(`${idOf(task)} ${task.title}`) },
    { label: tr('tasks.menu.copyTitle'), icon: I.copy, run: () => copy(task.title) },
  ];
  return { placeholder: tr('tasks.menu.copyWhat'), bare: true, numbers: true, items: (q) => opts.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) };
}

function copyManyMenu(tasks: Task[]): Picker {
  const opts: MenuItem[] = [
    { label: tr('tasks.bulk.copyIds'), icon: I.hash, keys: ['⌘', '.'], run: () => copyId(false) },
    { label: tr('tasks.bulk.copyIdsTitles'), icon: I.copy, keys: ['⌘', '⇧', '.'], run: () => copyId(true) },
    { label: tr('tasks.bulk.copyTitles'), icon: I.copy, run: () => copyText(tasks.map((x) => x.title).join('\n')) },
  ];
  return { placeholder: tr('tasks.menu.copyWhat'), bare: true, numbers: true, items: (q) => opts.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) };
}

/** The same value on every one of `xs`, else undefined. */
const same = <T,>(xs: T[]): T | undefined => (xs.length && xs.every((x) => x === xs[0]) ? xs[0] : undefined);

/**
 * The picked rows' menu, behind the bulk bar's More button: what the bar leaves out (Status, Date, Done and Delete are on
 * it), each only when it applies to what's picked. Priority, Tags, Project and Copy need a task among the picks, Make a
 * copy needs exactly one task.
 */
function bulkItems(t: Translate): Item[][] {
  const { tasks, subs } = pickedRows(), m = getModel();
  if (!tasks.length && !subs.length) return [];
  const owners = [...tasks.map((x) => x.owner), ...subs.map((x) => x.t.checklist[x.i]?.owner)];
  const owner = owners.every((o) => o?.id === owners[0]?.id) ? owners[0] : undefined;
  const p = m.project(same(tasks.map((x) => x.project)) ?? null);
  const props: Record<string, Omit<Item, 'pick' | 'keys'>> = {
    prio: { label: t('tasks.priority'), icon: <PrioIcon p={same(tasks.map((x) => x.priority)) ?? 0} /> },
    owner: { label: t('tasks.owner'), icon: owner ? <OwnerFace o={owner} /> : I.user },
    tags: { label: t('tasks.tags'), icon: I.hash },
    project: { label: t('tasks.project'), icon: <ProjectIcon c={p?.color} icon={p?.icon} /> },
  };
  const one = tasks.length === 1 && !subs.length ? tasks[0] : undefined;
  return [
    TASK_PROPERTIES.filter((x) => props[x.pick] && (x.pick === 'owner' || tasks.length)).map((x) => ({ ...props[x.pick]!, pick: x.pick, keys: x.keys })),
    [
      ...(tasks.length ? [{ label: t('tasks.menu.copy'), icon: I.copy, more: () => (one ? copyMenu(one) : copyManyMenu(tasks)) }] : []),
      ...(one ? [{ label: t('tasks.menu.makeCopy'), icon: I.plus, run: () => (setUI({ sel: { kind: 'task', id: one._id } }), duplicateTask()) }] : []),
    ],
  ];
}

/** A subtask's menu: its properties, then the same actions a task's menu has, where they apply to a subtask. */
function subtaskItems(t: Translate, key: string): Item[][] {
  const at = key.lastIndexOf(':'), id = key.slice(0, at), i = Number(key.slice(at + 1)), it = getModel().task(id)?.checklist[i];
  if (!it) return [];
  return [
    [
      { label: t('tasks.statusLabel'), icon: <StatusIcon s={subtaskStatus(it)} />, keys: ['S'], more: () => typed(subtaskStatusMenu(id, i)) },
      { label: t('tasks.owner'), icon: it.owner ? <OwnerFace o={it.owner} /> : I.user, keys: ['O'], more: () => typed(subtaskOwnerMenu(id, i)) },
      { label: t('tasks.date'), icon: I.cal, keys: ['⇧', 'D'], more: () => typed(subtaskDateMenu(id, i)) },
    ],
    [
      { label: t('tasks.menu.copy'), icon: I.copy, more: () => ({ placeholder: tr('tasks.menu.copyWhat'), numbers: true, items: (q) => [{ label: tr('tasks.menu.copyTitle'), icon: I.copy, run: () => copyText(it.text) }].filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) }) },
      { label: t('tasks.menu.makeCopy'), icon: I.plus, run: () => duplicateSubtask(id, i) },
      { label: t('tasks.rename'), icon: I.pencil, keys: ['R'], run: () => renameSubtask(id, i) },
    ],
    [{ label: t('tasks.subtask.delete'), icon: I.x, keys: ['⌘', '⌫'], danger: true, run: () => deleteSubtask(id, i) }],
  ];
}

function items(t: Translate, sub?: string, bulk?: boolean): Item[][] {
  if (bulk) return bulkItems(t);
  if (sub) return subtaskItems(t, sub);
  const sel = getUI().sel, m = getModel();
  if (!sel) return [];
  if (sel.kind === 'block') {
    const b = m.session(sel.id);
    if (!b) return [];
    const ts = m.tasksIn(b), allDone = ts.length > 0 && ts.every((task) => task.status === 'done');
    return [
      [
        { label: t('tasks.tag'), icon: I.hash, keys: ['L'], pick: 'tags' },
        { label: t('tasks.menu.move'), icon: I.cal, keys: ['H'], pick: 'when' },
      ],
      [
        { label: t('tasks.menu.editSession'), icon: I.pencil, keys: ['↵'], run: () => openBlockPop(b._id) },
        { label: t('tasks.rename'), icon: I.pencil, keys: ['R'], run: renameSel },
        { label: t('tasks.menu.addTasks'), icon: I.plus, keys: ['A'], run: addToBlock },
        ...(ts.length ? [{ label: allDone ? t('tasks.menu.reopenTasks') : t('tasks.menu.doneTasks'), icon: I.check, run: toggleDone }] : []),
      ],
      [{ label: t('tasks.menu.deleteSession'), icon: I.x, keys: ['⌫'], danger: true, run: delSel }],
    ];
  }
  const task = m.task(sel.id);
  if (!task) return [];
  const scheduled = !!task.sessionId, done = task.status === 'done', p = m.project(task.project);
  const props: Record<string, Omit<Item, 'pick' | 'keys'>> = {
    status: { label: t('tasks.statusLabel'), icon: <StatusIcon s={task.status} /> },
    prio: { label: t('tasks.priority'), icon: <PrioIcon p={task.priority} /> },
    owner: { label: t('tasks.owner'), icon: task.owner ? <OwnerFace o={task.owner} /> : I.user },
    when: { label: t('tasks.date'), icon: I.cal },
    tags: { label: t('tasks.tags'), icon: I.hash },
    project: { label: t('tasks.project'), icon: <ProjectIcon c={p?.color} icon={p?.icon} /> },
    link: { label: task.link ? t('tasks.link.edit') : t('tasks.link.add'), icon: I.link },
  };
  if (task.parent)
    return [
      TASK_PROPERTIES.filter((x) => x.pick !== 'link').map((x) => ({ ...props[x.pick]!, ...(x.pick === 'when' ? { label: t('tasks.date') } : {}), pick: x.pick, keys: x.keys })),
      [
        { label: t('tasks.menu.copy'), icon: I.copy, more: () => copyMenu(task) },
        { label: t('tasks.menu.makeCopy'), icon: I.plus, run: duplicateTask },
        { label: t('tasks.rename'), icon: I.pencil, keys: ['R'], run: renameSel },
      ],
      [{ label: t('tasks.subtask.delete'), icon: I.x, keys: ['⌘', '⌫'], danger: true, run: delSel }],
    ];
  return [
    TASK_PROPERTIES.map((x) => ({ ...props[x.pick]!, pick: x.pick, keys: x.keys })),
    [{ label: done ? t('tasks.menu.reopen') : t('tasks.cmd.markDone'), icon: I.check, run: toggleDone }],
    [
      { label: t('tasks.menu.copy'), icon: I.copy, more: () => copyMenu(task) },
      { label: t('tasks.menu.makeCopy'), icon: I.plus, run: duplicateTask },
      { label: t('tasks.rename'), icon: I.pencil, keys: ['R'], run: renameSel },
      ...(scheduled ? [{ label: t('tasks.session.offCalendar'), icon: I.x, keys: getUI().page === 'cal' ? ['⌫'] : undefined, run: removeFromCalendar }] : []),
    ],
    [{ label: t('tasks.menu.deleteTask'), icon: I.x, keys: ['⌘', '⌫'], danger: true, run: delSel }],
  ];
}

export function ContextMenu({ x, y, sub: subtask, bulk }: { x: number; y: number; sub?: string; bulk?: boolean }): ReactElement | null {
  useModel();
  useUI();
  const t = useT();
  const sections = items(t, subtask, bulk).filter((s) => s.length);
  const flat = sections.flat();
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  const [tall, setTall] = useState(false);
  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setTall(r.height > window.innerHeight - 16);
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: r.height > window.innerHeight - 16 ? 8 : y + r.height > window.innerHeight - 8 && y - r.height >= 8 ? y - r.height : Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
  }, [x, y]);

  const sub = useSubmenu({
    box,
    picker: (i) => {
      const it = flat[i];
      return it?.pick ? () => typed(pickMenu(it.pick!)) : it?.more;
    },
    setAt,
    done: closeTop,
  });

  const choose = (i: number) => {
    const it = flat[i];
    if (!it) return;
    if (sub.has(i)) return sub.open(i);
    closeTop();
    it.run?.();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (inSubmenu(e.target)) return;
      const stop = () => (e.preventDefault(), e.stopImmediatePropagation());
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        stop();
        sub.close();
        setAt((a) => stepIndex(a, e.key === 'ArrowDown' ? 1 : -1, flat.length));
      } else if (e.key === 'Enter') {
        stop();
        choose(at);
      } else if (e.key === 'ArrowRight' && sub.has(at)) {
        stop();
        sub.open(at);
      } else if (e.key === 'ArrowLeft' && sub.shown !== null) {
        stop();
        sub.close();
      } else if (e.key === 'Escape') {
        stop();
        if (sub.shown !== null) sub.close();
        else closeTop();
      } else {
        const i = itemFor(flat, comboOf(e));
        if (i < 0) return;
        stop();
        choose(i);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  if (!flat.length) return null;
  const opens = flat.some((_, i) => sub.has(i));
  let n = -1;
  return (
    <>
    <div ref={box} className={"pop ctxm" + (tall ? " tall" : "")} role="menu" style={pos} onContextMenu={(e) => e.preventDefault()} {...sub.menu}>
      {sections.map((s, si) => (
        <div key={si} className="ctx-sec">
          {s.map((it) => {
            const i = ++n;
            return (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className={`opt ${i === at ? 'on' : ''} ${it.danger ? 'danger' : ''}`}
                {...sub.item(i)}
                onClick={() => choose(i)}
              >
                <span className="ci">{it.icon}</span>
                <span className="lab">{it.label}</span>
                <RowEnd keys={(it.keys ?? []).map((k) => <kbd key={k}>{keyCap(k)}</kbd>)} more={sub.has(i)} moreRoom={opens} />
              </button>
            );
          })}
        </div>
      ))}
    </div>
    {sub.card}
    </>
  );
}
