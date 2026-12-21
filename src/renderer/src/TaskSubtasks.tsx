// The task page's Subtasks. With none, a muted "Add subtasks" row that turns into the first one's field in the same
// space, so nothing below moves. Then a header that folds them, with their progress
// and a plain add button, and a rounded row per subtask that hovers, picks, right-clicks and takes the same
// keys as a row in the list. A subtask is a task of its own: clicking it opens its page. A task that still has checklist
// items from before subtasks were tasks shows them after its subtasks, editable as before. Adding stays open for the
// next one until Enter on an empty line or Esc; every change is one undoable step.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { t as tr } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';
import { DUR, EASE, easeCss } from '../../shared/motion';
import { subtaskOp } from '../../shared/ops';
import { dateTone, rowMeta } from '../../shared/rowMeta';
import { rangeTo, toggleRow } from '../../shared/selection';
import { finished, nudgedSubtask, rankAt, subtaskStatus, taskProgress } from '../../shared/tasksModel';
import { todayKey } from '../../shared/time';
import { idOf, STATUS_KEY, type Task } from '../../shared/types';
import { openPropCard, pick, pickSubtaskDate, pickSubtaskOwner, pickSubtaskStatus, subtaskDateMenu, subtaskOwnerMenu, subtaskStatusMenu, type PickKind } from './actions';
import { BulkBar } from './BulkBar';
import { act, getModel, useModel } from './data';
import { DatePicker } from './DatePicker';
import { Dot, I, OwnerFace, PrioIcon, ProgressRing, StatusIcon } from './icons';
import { focusReturning } from './focusReturn';
import { rowClickOf, rowPress } from './rowClick';
import { endKeyNav, keyNav } from './rowHover';
import { getUI, setUI, useUI } from './store';
import { deleteSubtask, moveSubtask, openSubtaskMenu, renameSubtaskTo, setSubtaskDate } from './subtaskActions';
import { goBack, openTask } from './Tabs';

/** What a task page shows once it opens: a checklist item to bring into view and flash (and maybe rename), or the subtask you came back from, in view only. */
let pending: { id: string; index?: number; child?: string; edit?: boolean } | null = null;

/** Opens a task's page with one of its checklist items in view, optionally renaming it. */
export function openSubtask(id: string, index: number, edit = false): void {
  pending = { id, index, edit };
  openTask(id);
}

/** Opens a subtask's own page; going back lands on its task with that subtask in view. */
export function openChild(child: Task): void {
  if (child.parent) pending = { id: child.parent, child: child._id };
  openTask(child._id);
}

/** Opens a subtask's task with that subtask in view. */
export function openParent(child: Task): void {
  if (!child.parent) return;
  pending = { id: child.parent, child: child._id };
  endKeyNav();
  openTask(child.parent);
}

/** Leaves a task page: a subtask's goes to its task with the subtask in view, any other to the page it was opened from. */
export function leaveTask(): void {
  const task = getModel().task(getUI().detail);
  if (task && getModel().parentOf(task)) openParent(task);
  else goBack();
}

const keyOf = (id: string, i: number) => `${id}:${i}`;

/** The picks while all of them are this task's subtasks: the bar of bulk actions, floating over the page. */
export function SubtaskPicks({ task }: { task: Task }): ReactElement | null {
  const ui = useUI(), m = useModel();
  const mine = (k: string) => k.startsWith(`${task._id}:`) || m.task(k)?.parent === task._id;
  return ui.picked.length && ui.picked.every(mine) ? <BulkBar /> : null;
}

/** Opens a picker for a subtask as the list's keys and chips do, by focusing it first. */
const pickFor = (id: string, kind: PickKind) => {
  setUI({ sel: { kind: 'task', id }, picked: getUI().picked.includes(id) ? getUI().picked : [] });
  pick(kind);
};

export function TaskSubtasks({ task, canAdd = true }: { task: Task; canAdd?: boolean }): ReactElement | null {
  const t = useT(), ui = useUI(), m = useModel();
  const list = task.checklist, id = task._id;
  const [shut, setShut] = useState(false);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ kind: 'child' | 'item'; from: number; to: number } | null>(null);
  const box = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), focusAt = useRef<string | null>(null);
  const kids = m.children(id);
  const empty = !kids.length && !list.length;
  const progress = taskProgress(m, task), today = todayKey();
  const keys = [...kids.map((c) => c._id), ...list.map((_, i) => keyOf(id, i))];
  const picking = ui.picked.some((k) => keys.includes(k));
  const rows = () => [...(box.current?.querySelectorAll<HTMLElement>('.tp-sub[tabindex]') ?? [])];

  useEffect(() => {
    if (pending?.id !== id) return;
    const { index, child, edit } = pending;
    pending = null;
    setShut(false);
    requestAnimationFrame(() => {
      const el = box.current?.querySelector<HTMLElement>(child ? `.tp-sub[data-child="${child}"]` : `.tp-sub[data-index="${index}"]`);
      el?.scrollIntoView({ block: 'center' });
      if (!child) el?.animate([{ background: 'var(--shine)' }, { background: 'var(--well)' }], { duration: DUR.highlight, easing: easeCss(EASE.enter) });
      if (edit && index !== undefined) setEditing(keyOf(id, index));
    });
  }, [id]);

  useEffect(() => {
    if (adding && document.activeElement !== field.current) field.current?.focus();
  }, [empty]);

  useEffect(() => {
    if (focusAt.current === null) return;
    const el = box.current?.querySelector<HTMLElement>(focusAt.current);
    focusAt.current = null;
    el?.focus({ preventScroll: false });
  });

  const startAdd = () => {
    setShut(false);
    setAdding(true);
    requestAnimationFrame(() => field.current?.focus());
  };
  const endAdd = () => {
    setAdding(false);
    setText('');
  };
  const add = (title: string) => void act(subtaskOp(id, title));
  const commitAdd = () => {
    if (!text.trim()) return endAdd();
    add(text);
    setText('');
  };
  const moveChild = (from: number, to: number) => {
    const rank = rankAt(kids, from, to);
    if (rank !== null) void act({ kind: 'updateTask', id: kids[from]!._id, patch: { rank } }, tr('tasks.subtask.moved'));
  };
  const nudge = (kind: 'child' | 'item', i: number, dir: 1 | -1) => {
    const n = nudgedSubtask(kind === 'child' ? kids.length : list.length, i, dir);
    if (!n) return;
    if (kind === 'child') {
      moveChild(i, n.to);
      focusAt.current = `.tp-sub[data-child="${kids[i]!._id}"]`;
    } else {
      moveSubtask(id, i, n.to);
      focusAt.current = `.tp-sub[data-index="${n.at}"]`;
    }
  };
  const pickRow = (k: string, range: boolean) => {
    const s = getUI();
    const next = range && s.picked.length ? rangeTo({ picked: s.picked, anchor: s.pickAnchor }, keys, k, null) : toggleRow({ picked: s.picked, anchor: s.pickAnchor }, k);
    setUI({ picked: next.picked, pickAnchor: next.anchor });
  };
  /** Keys shared by both kinds of row: moving between rows, and leaving them. Returns whether it handled the key. */
  const stepKey = (e: KeyboardEvent<HTMLDivElement>, go: (f: () => void) => void): boolean => {
    const all = rows(), at = all.indexOf(e.currentTarget);
    if (e.key === 'ArrowDown' || e.key === 'j') return (go(() => all[at + 1]?.focus()), true);
    if (e.key === 'ArrowUp' || e.key === 'k') return (go(() => all[at - 1]?.focus()), true);
    if (e.key === 'Escape' && !getUI().picked.length) return (go(() => e.currentTarget.blur()), true);
    return false;
  };
  const guard = (e: KeyboardEvent<HTMLDivElement>) => (f: () => void) => {
    e.preventDefault();
    e.stopPropagation();
    f();
  };
  const onChildKey = (e: KeyboardEvent<HTMLDivElement>, c: Task, i: number) => {
    if (e.target !== e.currentTarget) return;
    const k = e.key, mod = e.metaKey || e.ctrlKey, go = guard(e);
    if ((k === 'ArrowDown' || k === 'ArrowUp') && e.altKey) return go(() => nudge('child', i, k === 'ArrowDown' ? 1 : -1));
    if (mod || e.altKey) {
      if (mod && (k === 'Backspace' || k === 'Delete') && !getUI().picked.length) go(() => void act({ kind: 'deleteTask', id: c._id }, tr('tasks.subtask.deleted')));
      return;
    }
    if (stepKey(e, go)) return;
    if (k === 'Enter') return go(() => openChild(c));
    if (k === 'r') return go(() => setEditing(c._id));
    if (k === 'x') return go(() => pickRow(c._id, false));
    const kinds: Record<string, PickKind> = { s: 'status', p: 'prio', o: 'owner', l: 'tags', D: 'when', P: 'project' };
    if (kinds[k]) return go(() => (getUI().picked.length ? pick(kinds[k]!) : pickFor(c._id, kinds[k]!)));
  };
  const onItemKey = (e: KeyboardEvent<HTMLDivElement>, i: number) => {
    if (e.target !== e.currentTarget) return;
    const k = e.key, mod = e.metaKey || e.ctrlKey, picks = getUI().picked.length > 0, go = guard(e);
    if ((k === 'ArrowDown' || k === 'ArrowUp') && e.altKey) return go(() => nudge('item', i, k === 'ArrowDown' ? 1 : -1));
    if (mod || e.altKey) {
      if (mod && (k === 'Backspace' || k === 'Delete') && !picks) go(() => deleteSubtask(id, i));
      return;
    }
    if (stepKey(e, go)) return;
    if (k === 'Enter' || k === 'r') return go(() => setEditing(keyOf(id, i)));
    if (k === 'x') return go(() => pickRow(keyOf(id, i), false));
    if (k === 's') return go(() => (picks ? pick('status') : pickSubtaskStatus(id, i)));
    if (k === 'o') return go(() => (picks ? pick('owner') : pickSubtaskOwner(id, i)));
    if (k === 'D') return go(() => (picks ? pick('when') : pickSubtaskDate(id, i)));
  };
  const dragProps = (kind: 'child' | 'item', i: number, last: boolean, draggable: boolean) => {
    const live = drag?.kind === kind && drag.to !== drag.from && drag.to !== drag.from + 1 ? drag : null;
    return {
      cls: live?.to === i ? 'drop-above' : live?.to === i + 1 && last ? 'drop-below' : '',
      props: {
        draggable,
        onDragStart: (e: React.DragEvent) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-yoji-subtask', String(i));
          setDrag({ kind, from: i, to: i });
        },
        onDragOver: (e: React.DragEvent) => {
          if (drag?.kind !== kind) return;
          e.preventDefault();
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect(), to = e.clientY < r.top + r.height / 2 ? i : i + 1;
          if (to !== drag.to) setDrag({ ...drag, to });
        },
        onDrop: (e: React.DragEvent) => {
          if (drag?.kind !== kind) return;
          e.preventDefault();
          e.stopPropagation();
          setDrag(null);
          if (kind === 'child') moveChild(drag.from, drag.to);
          else moveSubtask(id, drag.from, drag.to);
        },
        onDragEnd: () => setDrag(null),
      },
    };
  };
  const pickBox = (k: string) => {
    const on = ui.picked.includes(k);
    return (
      <span
        className={`pk ${on ? 'on' : ''}`}
        role="checkbox"
        aria-checked={on}
        aria-label={on ? t('tasks.unselect') : t('tasks.select')}
        title={`${t('tasks.select')}  X`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          pickRow(k, e.shiftKey);
        }}
      >
        <i>{on ? I.check : null}</i>
      </span>
    );
  };
  const titleField = (key: string, value: string, save: (v: string) => void) => (
    <textarea
      rows={1}
      className="subtask-field"
      autoFocus
      aria-label={t('tasks.subtask.title')}
      defaultValue={value}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        save(e.currentTarget.value);
        setEditing(null);
        focusAt.current = `.tp-sub[data-key="${key}"]`;
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === 'Escape') {
          e.currentTarget.value = value;
          e.currentTarget.blur();
        }
      }}
    />
  );

  const newRow = (className: string) => (
    <div className={className}>
      <span className="tp-check" aria-hidden="true">
        <StatusIcon s="todo" />
      </span>
      <textarea
        ref={field}
        rows={1}
        className="subtask-field"
        aria-label={t('tasks.subtask.title')}
        placeholder={t('tasks.subtask.addHint')}
        value={text}
        onChange={(e) => setText(e.target.value.replace(/\n/g, ' '))}
        onBlur={(e) => {
          if (!e.currentTarget.isConnected) return;
          if (e.currentTarget.value.trim()) add(e.currentTarget.value);
          endAdd();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            commitAdd();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.currentTarget.value = '';
            endAdd();
          }
        }}
      />
    </div>
  );

  if (empty)
    return canAdd ? (
      <div className="tp-subs subtasks unset" role="group" aria-label={t('tasks.subtasks')} ref={box}>
        {adding ? (
          newRow('tp-subs-new tp-adding')
        ) : (
          <button type="button" className="tp-subs-add" onClick={startAdd}>
            {I.plus}
            <span>{t('tasks.subtask.addMany')}</span>
          </button>
        )}
      </div>
    ) : null;

  return (
    <div className={`tp-subs subtasks ${shut ? 'shut' : ''} ${picking ? 'picking' : ''}`} role="group" aria-label={t('tasks.subtasks')} ref={box} onFocus={(e) => {
      if (document.documentElement.dataset.input === 'key' && !focusReturning() && (e.target as Element).matches('.tp-sub[tabindex]')) keyNav();
    }} onKeyDown={(e) => {
      if (e.key === 'Enter') e.stopPropagation();
    }}>
      <div className="tp-subhead">
        <button type="button" className={`tp-sublab ${shut ? 'shut' : ''}`} aria-expanded={!shut} title={shut ? t('tasks.subtasks.expandHint') : t('tasks.subtasks.collapseHint')} onClick={() => setShut((v) => !v)}>
          {I.chev}
          {t('tasks.subtasks')}
        </button>
        {progress.total ? (
          <span role="img" aria-label={t('tasks.subtasks.progress', { done: progress.done, count: progress.total })} className={`tp-progress ${progress.ratio >= 1 ? 'all' : ''}`}>
            <ProgressRing ratio={progress.ratio} />
            {progress.done}/{progress.total}
          </span>
        ) : null}
        <span className="sp" />
        {canAdd ? (
          <button type="button" className="tp-ib" aria-label={t('tasks.subtask.new')} title={t('tasks.subtask.new')} onClick={startAdd}>
            {I.plus}
          </button>
        ) : null}
      </div>
      {shut ? null : (
        <div className="tp-sublist">
          {kids.map((c, i) => {
            const picked = ui.picked.includes(c._id), meta = rowMeta(m, c, ui.display, true, today), d = dragProps('child', i, i === kids.length - 1, editing !== c._id);
            return (
              <div
                key={c._id}
                tabIndex={0}
                data-child={c._id}
                data-task={c._id}
                data-key={c._id}
                aria-label={t('tasks.subtask.nth', { n: i + 1, title: c.title })}
                aria-selected={picked}
                className={`tp-sub child ${finished(c) ? 'on' : ''} ${picked ? 'picked' : ''} ${d.cls}`}
                {...d.props}
                {...rowPress}
                onKeyDown={(e) => onChildKey(e, c, i)}
                onClick={(e) => {
                  if (editing === c._id) return;
                  const how = rowClickOf(e);
                  if (how === 'open') openChild(c);
                  else if (how === 'toggle') pickRow(c._id, false);
                  else if (how === 'range') pickRow(c._id, true);
                }}
              >
                {pickBox(c._id)}
                <button
                  type="button"
                  className="tp-check"
                  aria-haspopup="menu"
                  aria-label={t('tasks.subtask.statusFor', { n: i + 1, title: c.title, status: t(STATUS_KEY[c.status]) })}
                  title={`${t('tasks.statusLabel')}  S`}
                  data-prop="status"
                  data-prop-for={c._id}
                  onClick={(e) => (e.stopPropagation(), pickFor(c._id, 'status'))}
                >
                  <StatusIcon s={c.status} />
                </button>
                {editing === c._id ? (
                  titleField(c._id, c.title, (v) => void (v.trim() && v.trim() !== c.title && act({ kind: 'updateTask', id: c._id, patch: { title: v.trim() } })))
                ) : (
                  <span className="subtask-text">{c.title}</span>
                )}
                <span className="tp-chips">
                  {c.priority ? (
                    <button type="button" className="tp-chip icon" title={`${t('tasks.priority')}  P`} aria-label={t('tasks.priority')} data-prop="prio" data-prop-for={c._id} onClick={(e) => (e.stopPropagation(), pickFor(c._id, 'prio'))}>
                      <PrioIcon p={c.priority} />
                    </button>
                  ) : null}
                  {meta.when || meta.due ? (
                    <button type="button" className={`tp-chip ${(meta.when ?? meta.due)!.tone}`} title={`${t('tasks.date')}  ⇧D`} data-prop="when" data-prop-for={c._id} onClick={(e) => (e.stopPropagation(), pickFor(c._id, 'when'))}>
                      {(meta.when ?? meta.due)!.tone === 'late' ? I.calX : I.cal}
                      {(meta.when ?? meta.due)!.label}
                    </button>
                  ) : null}
                  {meta.tag ? (
                    <button type="button" className="tp-chip" title={`${t('tasks.tags')}  L`} data-prop="tags" data-prop-for={c._id} onClick={(e) => (e.stopPropagation(), pickFor(c._id, 'tags'))}>
                      <Dot c={meta.tag.color} />
                      {meta.tag.name}
                      {meta.tag.more ? ` +${meta.tag.more}` : ''}
                    </button>
                  ) : null}
                </span>
                <button
                  type="button"
                  className={`tp-owner ${c.owner ? '' : 'none'}`}
                  title={`${c.owner ? t('tasks.ownerName', { name: c.owner.name }) : t('tasks.owner')}  O`}
                  aria-label={c.owner ? t('tasks.ownerName', { name: c.owner.name }) : t('tasks.owner')}
                  data-prop="owner"
                  data-prop-for={c._id}
                  onClick={(e) => (e.stopPropagation(), pickFor(c._id, 'owner'))}
                >
                  {c.owner ? <OwnerFace o={c.owner} size={20} /> : I.user}
                </button>
              </div>
            );
          })}
          {list.map((it, i) => {
            const k = keyOf(id, i), picked = ui.picked.includes(k), d = dragProps('item', i, i === list.length - 1, editing !== k);
            return (
              <div
                key={k}
                tabIndex={0}
                data-index={i}
                data-task-id={id}
                data-subtask={k}
                data-key={k}
                aria-label={t('tasks.subtask.nth', { n: kids.length + i + 1, title: it.text })}
                aria-selected={picked}
                className={`tp-sub ${it.done ? 'on' : ''} ${picked ? 'picked' : ''} ${d.cls}`}
                {...d.props}
                onKeyDown={(e) => onItemKey(e, i)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  openSubtaskMenu(e.clientX || r.left + 40, e.clientY || r.bottom, id, i);
                }}
              >
                {pickBox(k)}
                <button
                  type="button"
                  className="tp-check"
                  aria-haspopup="menu"
                  aria-label={t('tasks.subtask.statusFor', { n: kids.length + i + 1, title: it.text, status: t(STATUS_KEY[subtaskStatus(it)]) })}
                  title={`${t('tasks.statusLabel')}  S`}
                  onClick={(e) => openPropCard(e.currentTarget, 'status', () => subtaskStatusMenu(id, i))}
                >
                  <StatusIcon s={subtaskStatus(it)} />
                </button>
                {editing === k ? (
                  titleField(k, it.text, (v) => (v.trim() ? renameSubtaskTo(id, i, v) : deleteSubtask(id, i)))
                ) : (
                  <span className="subtask-text" onClick={() => setEditing(k)}>{it.text}</span>
                )}
                <DatePicker
                  className="subtask-date"
                  label={t('tasks.subtask.dateFor', { n: kids.length + i + 1, title: it.text })}
                  placeholder=""
                  value={it.date ?? ''}
                  tone={it.date && !it.done ? dateTone(it.date, today) : ''}
                  onChange={(v) => setSubtaskDate(id, i, v)}
                  onOpen={(el) => openPropCard(el, 'when', () => subtaskDateMenu(id, i))}
                />
                <button
                  type="button"
                  className={`tp-owner ${it.owner ? '' : 'none'}`}
                  title={`${it.owner ? t('tasks.ownerName', { name: it.owner.name }) : t('tasks.owner')}  O`}
                  aria-label={it.owner ? t('tasks.ownerName', { name: it.owner.name }) : t('tasks.owner')}
                  onClick={(e) => openPropCard(e.currentTarget, 'owner', () => subtaskOwnerMenu(id, i))}
                >
                  {it.owner ? <OwnerFace o={it.owner} size={20} /> : I.user}
                </button>
              </div>
            );
          })}
          {adding ? newRow('tp-sub tp-adding') : null}
        </div>
      )}
    </div>
  );
}

/** A subtask's line under its title: "Subtask of", its task's status, number and title (which open it), and that task's progress. */
export function ParentLine({ task }: { task: Task }): ReactElement | null {
  const t = useT(), m = useModel();
  const parent = m.parentOf(task);
  if (!parent) return null;
  const p = taskProgress(m, parent);
  return (
    <div className="tp-parent">
      <span className="tp-parent-lab">{t('tasks.subtask.of')}</span>
      <button type="button" className="tp-parent-link" title={t('tasks.subtask.openParent', { title: parent.title })} onClick={() => openParent(task)}>
        <StatusIcon s={parent.status} />
        <span className="tp-parent-id">{idOf(parent)}</span>
        <span className="tp-parent-title">{parent.title}</span>
      </button>
      {p.total ? (
        <span role="img" aria-label={t('tasks.subtasks.progress', { done: p.done, count: p.total })} className={`tp-parent-ring ${p.ratio >= 1 ? 'all' : ''}`}>
          <ProgressRing ratio={p.ratio} />
          {p.done}/{p.total}
        </span>
      ) : null}
    </div>
  );
}
