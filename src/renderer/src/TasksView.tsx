// The Tasks view: list or board, with the filter bar, bulk bar, inline rename and drag to reorder.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent, type ReactElement, type ReactNode } from 'react';
import { dateTone, rowMeta, type RowMeta } from '../../shared/rowMeta';
import { dayLabel, todayKey } from '../../shared/time';
import { idOf, PRIO_KEY, STATUS_KEY, type Task } from '../../shared/types';
import { useT } from '../../shared/i18n/react';
import { clickTask, DATE_FILTERS, openDisplay, openFilters, openQuick, pick, pickSubtaskDate, pickSubtaskOwner, rangePick, reorder, togglePick, type PickKind } from './actions';
import { parseKey, prunePicks, subKey } from '../../shared/selection';
import { Board } from './Board';
import { Offline, useLoadState } from './Connection';
import { GettingStarted } from './FirstRun';
import { act, getModel, useModel } from './data';
import { BulkBar } from './BulkBar';
import { openSubtask } from './TaskSubtasks';
import { openSubtaskMenu } from './subtaskActions';
import { Dot, I, OwnerFace, PrioIcon, ProgressRing, ProjectIcon, StatusIcon } from './icons';
import { useFlip } from './motion';
import { openIconPicker } from './ProjectIconPicker';
import { NO_FILTERS, setUI, useUI, type Display, type UI } from './store';
import { allHidden, filterCount, finished, groupFolded, groups, hiddenStatuses, movedSubtask, OPEN_STATUSES, overviewTab, projectTabs, sectioned, subtaskStatus, taskProgress, toggledSubtask, type Group } from '../../shared/tasksModel';
import type { Model } from '../../shared/model';
import { subtaskOp } from '../../shared/ops';
import { TitleText } from './TitleText';
import './subtasks.css';
import { keyText } from './platform';
import { offsetsOf, tailGap, windowRuns } from './windowRuns';
import { heldTop, takeReturn } from './listReturn';
import { rowClickOf, rowPress } from './rowClick';
import { trackRowHover } from './rowHover';

export function GroupIconView({ icon }: { icon: Group['icon'] }): ReactElement {
  if ('status' in icon) return <StatusIcon s={icon.status} />;
  if ('prio' in icon) return <PrioIcon p={icon.prio} />;
  if ('tag' in icon) return <Dot c={getModel().tagColor(icon.tag)} />;
  if ('project' in icon) return <ProjectIcon c={getModel().project(icon.project)?.color} icon={getModel().project(icon.project)?.icon} />;
  if (icon.kind === 'all') return <span style={{ color: 'var(--icon)' }}>{I.list}</span>;
  if (icon.kind === 'over') return <span style={{ color: 'var(--orange)' }}>{I.clock}</span>;
  if (icon.kind === 'today') return <span style={{ color: 'var(--acc)' }}>{I.dotc}</span>;
  return <span style={{ color: 'var(--icon)' }}>{I.cal}</span>;
}

/** Hides a group's status from the task views; it moves to the Hidden tray. */
export function HideButton({ g }: { g: Group }): ReactElement | null {
  const t = useT();
  if (!g.hides) return null;
  const s = g.hides;
  return (
    <button
      className="hide"
      aria-label={t('tasks.hideName', { name: g.name })}
      onClick={(e) => {
        e.stopPropagation();
        setUI((u) => ({ hidden: [...u.hidden.filter((x) => x !== s), s] }));
      }}
    >
      {I.eyeOff}
    </button>
  );
}

/** Hidden statuses that still hold tasks here, each one click from coming back. */
export function HiddenTray({ board = false }: { board?: boolean }): ReactElement | null {
  const ui = useUI(), m = useModel(), t = useT();
  const hs = hiddenStatuses(m, ui);
  if (!hs.length) return null;
  return (
    <div className={board ? 'hidden-tray col-hidden' : 'hidden-tray'}>
      <span className="lbl">{t('tasks.hidden')}</span>
      {hs.map((h) => (
        <button key={h.status} className="hchip" aria-label={t('tasks.showName', { name: h.name })} onClick={() => setUI((u) => ({ hidden: u.hidden.filter((x) => x !== h.status) }))}>
          <StatusIcon s={h.status} />
          <span>{h.name}</span>
          <span className="n">{h.n}</span>
        </button>
      ))}
    </div>
  );
}

/** A progress ring and "2/5" for a task's subtasks, in a pill sized like the tag. With onToggle, clicking it folds the subtasks away or opens them again. */
export function SubCount({ t: task, open, onToggle }: { t: Task; open?: boolean; onToggle?: () => void }): ReactElement | null {
  const t = useT();
  const p = taskProgress(useModel(), task);
  if (!p.total) return null;
  const label = t('tasks.subtasks.progress', { done: p.done, count: p.total }), cls = `subc ${p.ratio >= 1 ? 'all' : ''}`;
  if (!onToggle)
    return (
      <span className={cls} aria-label={label}>
        <ProgressRing ratio={p.ratio} />
        {p.done}/{p.total}
      </span>
    );
  return (
    <button
      type="button"
      className={`${cls} fold ${open ? '' : 'shut'}`}
      aria-label={label}
      aria-expanded={open}
      title={open ? t('tasks.subtasks.hide') : t('tasks.subtasks.show')}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <ProgressRing ratio={p.ratio} />
      {p.done}/{p.total}
      <span className="chev">{I.chev}</span>
    </button>
  );
}

export function TitleEdit({ t: task }: { t: Task }) {
  const t = useT();
  const [v, setV] = useState(task.title);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const title = v.trim();
    if (save && title && title !== task.title) void act({ kind: 'updateTask', id: task._id, patch: { title } }, t('tasks.toast.renamed'));
    setUI({ editing: null });
  };
  return (
    <input
      className="ti-edit"
      autoFocus
      value={v}
      aria-label={t('tasks.taskTitle')}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      }}
    />
  );
}

let dragId: string | null = null;

/** A click on blank space (a row's empty part, between groups, the header, below the list) releases the focused row; picks stay until Esc or ✕. */
const deselect = () => setUI({ sel: null });

/** The checkbox in a row's left gutter: shows on hover, and on every row while anything is picked. ⇧-click picks a range. */
function PickBox({ k, on }: { k: string; on: boolean }) {
  const t = useT();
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
        if (e.shiftKey) rangePick(k);
        else togglePick(k);
      }}
    >
      <i>{on ? I.check : null}</i>
    </span>
  );
}

interface RowProps {
  t: Task;
  /** The key of the group it's in, looked up when a task is dropped on it so the drop sees the group as it is now. */
  gk: string;
  groupOf: (key: string) => Group | undefined;
  D: Display;
  meta: RowMeta;
  sel: boolean;
  picked: boolean;
  editing: boolean;
  open: boolean;
  foldable: boolean;
  /** The flash count while this row flashes, else 0. */
  flash: number;
}

const sameRow = (a: RowProps, b: RowProps): boolean =>
  (Object.keys(a) as (keyof RowProps)[]).every((k) => a[k] === b[k] || (k === 'meta' && JSON.stringify(a.meta) === JSON.stringify(b.meta)));

/** A row's chips on the right: project, deadline, date, first tag and owner, each opening its picker. */
function Chips({ task, meta, actOn }: { task: Task; meta: RowMeta; actOn: (kind: PickKind) => (e: React.MouseEvent) => void }): ReactElement {
  const t = useT();
  return (
        <span className="meta">
          {meta.project ? (
            <span className="pj" data-act="project" title={keyText(`${t('tasks.project')}  ⇧P`)} onClick={actOn('project')}>
              <ProjectIcon c={meta.project.color} icon={meta.project.icon} />
              {meta.project.name}
            </span>
          ) : null}
          {meta.due ? (
            <span className={`due ${meta.due.tone}`} data-act="when" onClick={actOn('when')}>
              {meta.due.tone === 'late' ? I.calX : I.cal}
              {meta.due.label}
            </span>
          ) : null}
          {meta.when ? (
            <span className={`when ${meta.when.tone}`} data-act="when" title={keyText(`${t('tasks.dueDate')}  ⇧D`)} onClick={actOn('when')}>
              {meta.when.tone === 'late' ? I.calX : I.cal}
              {meta.when.label}
            </span>
          ) : null}
          {meta.tag ? (
            <span className="tag" data-act="tags" title={`${t('tasks.tags')}  L`} onClick={actOn('tags')}>
              <Dot c={meta.tag.color} />
              {meta.tag.name}
              {meta.tag.more ? ` +${meta.tag.more}` : ''}
            </span>
          ) : null}
          {task.owner ? (
            <span className="owner" data-act="owner" title={`${t('tasks.ownerName', { name: task.owner.name })}  O`} onClick={actOn('owner')}>
              <OwnerFace o={task.owner} size={18} />
            </span>
          ) : null}
        </span>
  );
}

const Row = memo(function Row({ t: task, gk, groupOf, D, meta, sel, picked, editing, open, foldable, flash }: RowProps) {
  const t = useT();
  const [drop, setDrop] = useState<'above' | null>(null);
  const actOn = (kind: PickKind) => (e: React.MouseEvent) => {
    e.stopPropagation();
    setUI({ sel: { kind: 'task', id: task._id }, picked: [] });
    pick(kind);
  };
  return (
    <div
      key={flash ? `f${flash}` : 'r'}
      className={`row ${sel ? 'sel' : ''} ${picked ? 'picked' : ''} ${task.status === 'done' ? 'done' : ''} ${flash ? 'flash' : ''} ${drop ? 'drop-above' : ''}`}
      data-task={task._id}
      aria-selected={sel || picked}
      draggable={!editing}
      onDragStart={(e) => {
        dragId = task._id;
        e.dataTransfer.setData('text/yoji-task', task._id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => (dragId = null)}
      onDragOver={(e: DragEvent) => {
        if (!dragId || dragId === task._id) return;
        e.preventDefault();
        if (!drop) setDrop('above');
      }}
      onDragLeave={() => setDrop(null)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDrop(null);
        const id = e.dataTransfer.getData('text/yoji-task'), g = groupOf(gk);
        if (id && g) reorder(id, task._id, g);
      }}
      {...rowPress}
      onClick={(e) => {
        if (rowClickOf(e) !== 'none') clickTask(e, task._id);
      }}
    >
      <PickBox k={task._id} on={picked} />
      {D.prio ? (
        <span className="pr" data-act="prio" title={`${t('tasks.priority')}  P`} onClick={actOn('prio')}>
          {task.priority ? <PrioIcon p={task.priority} /> : null}
        </span>
      ) : null}
      {D.id ? <span className="id dim">{idOf(task)}</span> : null}
      <span data-act="status" title={`${t('tasks.statusLabel')}  S`} onClick={actOn('status')}>
        <StatusIcon s={task.status} />
      </span>
      <span className="tcell">
        {editing ? <TitleEdit t={task} /> : <span className="ti"><TitleText title={task.title} links /></span>}
        {editing ? null : (
          <SubCount
            t={task}
            open={open}
            onToggle={foldable ? () => setUI((s) => ({ folded: { ...s.folded, [task._id]: !s.folded[task._id] } })) : undefined}
          />
        )}
        {editing ? null : (
          <button type="button" className="sub-add" title={t('tasks.subtask.add')} aria-label={t('tasks.subtask.add')} onClick={(e) => { e.stopPropagation(); setAddingSub(task._id); }}>
            {I.plus}
          </button>
        )}
      </span>
      <Chips task={task} meta={meta} actOn={actOn} />
    </div>
  );
}, sameRow);

let addingSub: string | null = null;
const addingSubListeners = new Set<() => void>();
const setAddingSub = (id: string | null) => { addingSub = id; addingSubListeners.forEach((l) => l()); };
const useAddingSub = () => useSyncExternalStore((l) => (addingSubListeners.add(l), () => addingSubListeners.delete(l)), () => addingSub);

/** The inline field under a task's subtasks, opened from the row's hover plus. Enter adds and stays open for the next one. */
function SubAdd({ t: task, D }: { t: Task; D: Display }) {
  const t = useT();
  const [text, setText] = useState('');
  const add = () => {
    const v = text.trim();
    if (!v) return setAddingSub(null);
    void act(subtaskOp(task._id, v));
    setText('');
  };
  return (
    <div className={`row subrow sub-adding ${task.checklist.length || getModel().children(task._id).length ? '' : 'first'} last`} onClick={(e) => e.stopPropagation()}>
      {D.prio ? <span /> : null}
      {D.id ? <span /> : null}
      <span className="tree" aria-hidden="true" />
      <span className="tcell">
        <span className="subck">{I.plus}</span>
        <input
          autoFocus
          className="ti-edit"
          aria-label={t('tasks.subtask.title')}
          placeholder={t('tasks.subtask.addHint')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => { if (text.trim()) add(); setAddingSub(null); }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') add();
            if (e.key === 'Escape') setAddingSub(null);
          }}
        />
      </span>
      <span className="meta" />
    </div>
  );
}

/** The subtask being dragged to a new place under its task. */
let subDrag: { id: string; from: number } | null = null;

/** A subtask nested under its task, joined to it by a tree line; drag it up or down among its siblings. */
const SubRow = memo(function SubRow({ t: task, i, first, last, picked, D, today }: { t: Task; i: number; first: boolean; last: boolean; picked: boolean; D: Display; today: string }) {
  const t = useT();
  const it = task.checklist[i], key = subKey(task._id, i);
  const [drop, setDrop] = useState<'above' | 'below' | null>(null);
  const toggle = () => void act({ kind: 'updateTask', id: task._id, patch: { checklist: task.checklist.map((x, j) => (j === i ? toggledSubtask(x) : x)) } });
  const slot = (e: DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect(), above = e.clientY < r.top + r.height / 2, to = above ? i : i + 1;
    return { to, side: !subDrag || to === subDrag.from || to === subDrag.from + 1 ? null : above ? ('above' as const) : ('below' as const) };
  };
  return (
    <div
      className={`row subrow ${picked ? 'picked' : ''} ${it.done ? 'done' : ''} ${first ? 'first' : ''} ${last ? 'last' : ''} ${drop ? `drop-${drop}` : ''}`}
      data-flip={`${task._id}:${i}`}
      data-subtask={`${task._id}:${i}`}
      draggable
      onDragStart={(e) => {
        e.stopPropagation();
        subDrag = { id: task._id, from: i };
        e.dataTransfer.setData('text/yoji-subtask', `${task._id}:${i}`);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => (subDrag = null)}
      onDragOver={(e: DragEvent) => {
        if (subDrag?.id !== task._id) return;
        e.preventDefault();
        e.stopPropagation();
        const { side } = slot(e);
        if (side !== drop) setDrop(side);
      }}
      onDragLeave={() => setDrop(null)}
      onDrop={(e) => {
        if (subDrag?.id !== task._id) return;
        e.preventDefault();
        e.stopPropagation();
        setDrop(null);
        const { to, side } = slot(e), from = subDrag.from;
        subDrag = null;
        if (side) void act({ kind: 'updateTask', id: task._id, patch: { checklist: movedSubtask(task.checklist, from, to) } });
      }}
      aria-selected={picked}
      {...rowPress}
      onClick={(e) => {
        const c = rowClickOf(e);
        if (c === 'toggle') togglePick(key);
        else if (c === 'range') rangePick(key);
        else if (c === 'open') openSubtask(task._id, i);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openSubtaskMenu(e.clientX, e.clientY, task._id, i);
      }}
    >
      <PickBox k={key} on={picked} />
      {D.prio ? <span /> : null}
      {D.id ? <span /> : null}
      <span className="tree" aria-hidden="true" />
      <span className="tcell">
        <button
          type="button"
          role="checkbox"
          aria-checked={it.done}
          aria-label={t(it.done ? 'tasks.subtask.reopen' : 'tasks.subtask.complete', { title: it.text })}
          className="subck"
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
        >
          <StatusIcon s={subtaskStatus(it)} />
        </button>
        <span className="ti">{it.text}</span>
      </span>
      <span className="meta">
        {it.date ? (
          <span className={`when ${it.done ? '' : dateTone(it.date, today)}`} data-act="when" title={keyText(`${t('tasks.date')}  ⇧D`)} onClick={(e) => { e.stopPropagation(); pickSubtaskDate(task._id, i); }}>
            {!it.done && it.date < today ? I.calX : I.cal}
            {dayLabel(it.date)}
          </span>
        ) : null}
        {it.owner ? (
          <span className="owner" data-act="owner" title={`${t('tasks.ownerName', { name: it.owner.name })}  O`} onClick={(e) => { e.stopPropagation(); pickSubtaskOwner(task._id, i); }}>
            <OwnerFace o={it.owner} size={18} />
          </span>
        ) : null}
      </span>
    </div>
  );
});

/** A subtask nested under its task, joined to it by a tree line: a task of its own, opened, picked and right-clicked like any row. */
const ChildRow = memo(function ChildRow({ t: task, D, meta, sel, picked, first, last }: { t: Task; D: Display; meta: RowMeta; sel: boolean; picked: boolean; first: boolean; last: boolean }) {
  const t = useT();
  const actOn = (kind: PickKind) => (e: React.MouseEvent) => {
    e.stopPropagation();
    setUI({ sel: { kind: 'task', id: task._id }, picked: [] });
    pick(kind);
  };
  return (
    <div
      className={`row subrow child ${sel ? 'sel' : ''} ${picked ? 'picked' : ''} ${finished(task) ? 'done' : ''} ${first ? 'first' : ''} ${last ? 'last' : ''}`}
      data-task={task._id}
      aria-selected={sel || picked}
      {...rowPress}
      onClick={(e) => {
        if (rowClickOf(e) !== 'none') clickTask(e, task._id);
      }}
    >
      <PickBox k={task._id} on={picked} />
      {D.prio ? (
        <span className="pr" data-act="prio" title={`${t('tasks.priority')}  P`} onClick={actOn('prio')}>
          {task.priority ? <PrioIcon p={task.priority} /> : null}
        </span>
      ) : null}
      {D.id ? <span className="id dim">{idOf(task)}</span> : null}
      <span className="tree" aria-hidden="true" />
      <span className="tcell">
        <span className="subck" data-act="status" title={`${t('tasks.statusLabel')}  S`} onClick={actOn('status')}>
          <StatusIcon s={task.status} />
        </span>
        <span className="ti"><TitleText title={task.title} links /></span>
      </span>
      <Chips task={task} meta={meta} actOn={actOn} />
    </div>
  );
});

function GroupBlock({ g, folded, children }: { g: Group; folded: boolean; children: ReactNode }) {
  const t = useT();
  return (
    <div
      className={`grp ${folded ? 'collapsed' : ''}`}
      onDragOver={(e) => {
        if (!dragId || !g.target) return;
        e.preventDefault();
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData('text/yoji-task');
        if (id) reorder(id, null, g);
      }}
    >
      <div className="gh" onClick={() => setUI((s) => ({ collapsed: { ...s.collapsed, [g.key]: !groupFolded(s.collapsed, g) } }))}>
        <span className="chev">{I.chev}</span>
        <GroupIconView icon={g.icon} />
        <span>{g.name}</span>
        <span className="n">{g.items.length}</span>
        {g.status ? (
          <button
            className="add"
            title={`${t('tasks.newTask')}  N`}
            onClick={(e) => {
              e.stopPropagation();
              openQuick(g.status, undefined, g.section?.project);
            }}
          >
            {I.plus}
          </button>
        ) : null}
        <HideButton g={g} />
      </div>
      <div className="rows" data-g={g.key}>
        <div>{g.items.length ? children : <div className="row-empty">{t('tasks.noTasks')}</div>}</div>
      </div>
    </div>
  );
}

/** A project's status groups on the overview's All tab, under a header that folds them together. */
function ProjectSection({ section, gs, children }: { section: NonNullable<Group['section']>; gs: Group[]; children: ReactNode }) {
  const ui = useUI(), m = useModel(), t = useT(), p = m.project(section.project), shut = !!ui.collapsed[section.key];
  const open = gs.reduce((n, g) => n + g.items.filter((x) => OPEN_STATUSES.includes(x.status)).length, 0);
  return (
    <div className={`psec ${shut ? 'collapsed' : ''}`}>
      <div className="pgh" onClick={() => setUI((s) => ({ collapsed: { ...s.collapsed, [section.key]: !s.collapsed[section.key] } }))}>
        <span className="chev">{I.chev}</span>
        <ProjectIcon c={p?.color} icon={p?.icon} size={16} />
        <span>{p?.name ?? t('tasks.noProject')}</span>
        {open ? <span className="n">{open}</span> : null}
      </div>
      {shut ? null : children}
    </div>
  );
}

/** The list's groups, with each run of one project's groups gathered into its section. */
function GroupList({ gs, block }: { gs: Group[]; block: (g: Group) => ReactElement }) {
  const out: ReactElement[] = [];
  for (let i = 0; i < gs.length; ) {
    const section = gs[i].section;
    let j = i + 1;
    while (section && j < gs.length && gs[j].section?.key === section.key) j++;
    out.push(section ? <ProjectSection key={section.key} section={section} gs={gs.slice(i, j)}>{gs.slice(i, j).map(block)}</ProjectSection> : block(gs[i]));
    i = j;
  }
  return <>{out}</>;
}

/** One line of a group's list: a task, one of its subtasks, or the field adding a subtask under it. */
interface Line {
  key: string;
  t: Task;
  /** A subtask that's a task of its own. */
  child?: Task;
  first?: boolean;
  sub?: number;
  last?: boolean;
  add?: true;
}

/** A group's lines in order: each task, then its subtasks while they show, then the add field under the task you're adding to. */
function linesOf(m: Model, g: Group, ui: Pick<UI, 'showSubtasks' | 'folded'>, adding: string | null): Line[] {
  const out: Line[] = [];
  for (const t of g.items) {
    out.push({ key: t._id, t });
    if ((ui.showSubtasks && !ui.folded[t._id]) || adding === t._id) {
      const kids = m.children(t._id), n = kids.length + t.checklist.length;
      kids.forEach((c, i) => out.push({ key: c._id, t, child: c, first: i === 0, last: adding !== t._id && i === n - 1 }));
      t.checklist.forEach((_, i) => out.push({ key: subKey(t._id, i), t, sub: i, first: kids.length + i === 0, last: adding !== t._id && kids.length + i === n - 1 }));
    }
    if (adding === t._id) out.push({ key: `+${t._id}`, t, add: true });
  }
  return out;
}

/** Space taken by a group's header and margins until its rows, before it's been measured. */
const GAP = 36;

/** Measured row heights (per density) and group gaps, kept across visits so coming back to Tasks draws right the first time. */
const rowSizes = new Map<string, Map<string, number>>(), groupGaps = new Map<string, number>();

/** Where the list is scrolled and how tall it shows, updated once the view has moved half a screen from the last one so a scroll doesn't redraw every frame. */
function useScrollWindow(el: HTMLElement | null, start = 0): { top: number; h: number } {
  const [view, setView] = useState(() => ({ top: start, h: typeof window === 'undefined' ? 900 : window.innerHeight }));
  useLayoutEffect(() => {
    if (!el) return;
    const sync = () => {
      const top = el.scrollTop, h = el.clientHeight || window.innerHeight;
      setView((v) => (Math.abs(top - v.top) > v.h / 2 || h !== v.h ? { top, h } : v));
    };
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', sync);
      ro?.disconnect();
    };
  }, [el]);
  return view;
}

/** Keeps a task's object while its content is unchanged, so a fresh snapshot from the server doesn't redraw every row. */
function useKept(): (t: Task) => Task {
  const kept = useRef(new Map<string, { src: Task; out: Task }>());
  return (t) => {
    const k = kept.current.get(t._id);
    if (k?.src === t) return k.out;
    const out = k && JSON.stringify(k.out) === JSON.stringify(t) ? k.out : t;
    kept.current.set(t._id, { src: t, out });
    return out;
  };
}

/** All and each project above the Tasks overview. The pick is remembered across launches. */
function ProjectTabs() {
  const ui = useUI(), m = useModel(), t = useT(), on = overviewTab(m, ui);
  if (!m.projects.length) return null;
  return (
    <div className="pjtabs" role="tablist" aria-label={t('tasks.projects')}>
      {projectTabs(m).map((tab) => {
        const p = m.project(tab.id);
        return (
          <button key={tab.id ?? 'all'} role="tab" aria-selected={on === tab.id} className={`pjtab ${on === tab.id ? 'on' : ''}`} onClick={() => setUI({ pjTab: tab.id, sel: null, picked: [] })}>
            {p ? <ProjectIcon c={p.color} icon={p.icon} /> : <span className="pjall">{I.list}</span>}
            <span>{tab.name}</span>
          </button>
        );
      })}
    </div>
  );
}

function FilterBar() {
  const ui = useUI(), m = useModel(), t = useT(), f = ui.filters;
  const chips: { key: string; label: ReactElement; clear: () => void }[] = [];
  const add = (key: string, prefix: string, vals: string[], clear: () => void) =>
    vals.length &&
    chips.push({
      key,
      label: (
        <>
          <span className="fk">{prefix}</span>
          <span className="fv">{vals.join(', ')}</span>
        </>
      ),
      clear,
    });
  add('status', t('tasks.statusLabel'), f.status.map((s) => t(STATUS_KEY[s])), () => setUI((s) => ({ filters: { ...s.filters, status: [] } })));
  add('prio', t('tasks.priority'), f.prio.map((p) => t(PRIO_KEY[p])), () => setUI((s) => ({ filters: { ...s.filters, prio: [] } })));
  add('tags', t('tasks.tag'), f.tags, () => setUI((s) => ({ filters: { ...s.filters, tags: [] } })));
  add('projects', t('tasks.project'), (f.projects ?? []).map((id) => m.project(id)?.name ?? t('tasks.noProject')), () => setUI((s) => ({ filters: { ...s.filters, projects: [] } })));
  add('date', t('tasks.date'), f.date.map((d) => t(DATE_FILTERS.find(([k]) => k === d)![1])), () => setUI((s) => ({ filters: { ...s.filters, date: [] } })));
  if (ui.tag)
    chips.unshift({
      key: 'side-tag',
      label: (
        <>
          <span className="fk">{t('tasks.tag')}</span>
          <span className="fv">
            <Dot c={m.tagColor(ui.tag)} /> {ui.tag}
          </span>
        </>
      ),
      clear: () => setUI({ tag: null }),
    });
  if (!chips.length) return null;
  return (
    <div className="fbar">
      {chips.map((c) => (
        <span key={c.key} className="fchip">
          <button className="fbody" title={`${t('tasks.filter.edit')}  F`} onClick={openFilters}>
            {c.label}
          </button>
          <button className="fx" aria-label={t('tasks.filter.remove')} onClick={c.clear}>
            {I.x}
          </button>
        </span>
      ))}
      <button className="fadd" title={`${t('tasks.filter.add')}  F`} onClick={openFilters}>
        {I.plus}
      </button>
      <span className="sp" />
      <button className="linkbtn" onClick={() => setUI({ filters: NO_FILTERS, tag: null })}>
        {t('tasks.filter.clear')}
      </button>
    </div>
  );
}

function Skeleton() {
  const t = useT();
  return (
    <div className="tl skel" aria-busy="true" aria-label={t('tasks.loading')}>
      {[0, 1].map((g) => (
        <div key={g}>
          <div className="gh">
            <i style={{ width: 90 }} />
          </div>
          {[70, 52, 64, 44].slice(0, g ? 2 : 4).map((w, i) => (
            <div key={i} className="row">
              <i style={{ width: `${w}%` }} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function TasksView({ loading = false }: { loading?: boolean }): ReactElement {
  const ui = useUI(), m = useModel(), t = useT(), D = ui.display;
  const cols = [D.prio ? '16px' : '', D.id ? 'var(--id-col,48px)' : '', '16px', 'minmax(0,1fr)', 'auto'].filter(Boolean).join(' ');
  const gs = useMemo(() => groups(m, ui), [m, ui.tag, ui.group, ui.order, ui.showEmpty, ui.hidden, ui.filters, ui.project, ui.pjTab, ui.layout, ui.tick, t]);
  const list = useRef<HTMLDivElement | null>(null);
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  const listRef = useCallback((n: HTMLDivElement | null) => {
    if (n && n !== list.current) takeReturn(n, 'tasks', '.tl');
    list.current = n;
    setListEl(n);
  }, []);
  useFlip(list);
  const view = useScrollWindow(listEl, heldTop('tasks', '.tl'));
  useEffect(() => (listEl ? trackRowHover(listEl) : undefined), [listEl]);
  const adding = useAddingSub(), keep = useKept();
  const rowH = ui.density === 'compact' ? 33 : 40;
  const sizes = rowSizes.get(ui.density) ?? rowSizes.set(ui.density, new Map()).get(ui.density)!;
  const [, remeasure] = useState(0);
  const byKey = useRef(new Map<string, Group>());
  byKey.current = new Map(gs.map((g) => [g.key, g]));
  const groupOf = useCallback((k: string) => byKey.current.get(k), []);
  const picks = useMemo(() => new Set(ui.picked), [ui.picked]);
  const inProject = !!ui.project || !!overviewTab(m, ui) || sectioned(m, ui), today = todayKey();
  const pins = new Set([ui.sel?.kind === 'task' ? ui.sel.id : '', ui.editing, ui.peek, ui.flash?.id, adding, adding && `+${adding}`, dragId, subDrag && subKey(subDrag.id, subDrag.from)]);
  const from = view.top - view.h, to = view.top + 2 * view.h;
  const blocks = new Map<string, ReactElement>();
  let y = 0;
  for (const g of ui.layout === 'list' ? gs : []) {
    if (g.section && ui.collapsed[g.section.key]) continue;
    const folded = groupFolded(ui.collapsed, g), lines = linesOf(m, g, ui, adding);
    const offsets = offsetsOf(lines.map((l) => sizes.get(l.key) ?? rowH)), top = y + (groupGaps.get(g.key) ?? GAP);
    y = top + (folded ? 0 : g.items.length ? offsets[offsets.length - 1] : rowH);
    // A folded group keeps its first screen of rows mounted, so folding and unfolding glide with the rows in place.
    const runs = windowRuns(offsets, folded ? Math.max(from - top, 0) : from - top, folded ? Math.min(to - top, view.h) : to - top, lines.flatMap((l, i) => (pins.has(l.key) ? [i] : [])));
    const out: ReactElement[] = [];
    for (const r of runs) {
      if (r.gap) out.push(<div key={`gap${r.start}`} aria-hidden="true" style={{ height: r.gap }} />);
      for (const l of lines.slice(r.start, r.end)) {
        const t = keep(l.t);
        if (l.add) out.push(<SubAdd key={l.key} t={t} D={D} />);
        else if (l.child) out.push(<ChildRow key={l.key} t={keep(l.child)} D={D} meta={rowMeta(m, l.child, D, true, today)} sel={ui.sel?.kind === 'task' && ui.sel.id === l.child._id} picked={picks.has(l.child._id)} first={!!l.first} last={!!l.last} />);
        else if (l.sub !== undefined) out.push(<SubRow key={l.key} t={t} i={l.sub} first={!!l.first} last={!!l.last} picked={picks.has(l.key)} D={D} today={today} />);
        else
          out.push(
            <Row
              key={l.key}
              t={t}
              gk={g.key}
              groupOf={groupOf}
              D={D}
              meta={rowMeta(m, t, D, inProject, today)}
              sel={ui.sel?.kind === 'task' && ui.sel.id === t._id}
              picked={picks.has(t._id)}
              editing={ui.editing === t._id}
              open={!ui.folded[t._id]}
              foldable={ui.showSubtasks && !ui.picked.length}
              flash={ui.flash?.id === t._id ? ui.flash.n : 0}
            />,
          );
      }
    }
    const tail = tailGap(offsets, runs);
    if (tail) out.push(<div key="tail" aria-hidden="true" style={{ height: tail }} />);
    blocks.set(g.key, <GroupBlock key={g.key} g={g} folded={folded}>{out}</GroupBlock>);
  }
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    let moved = false;
    for (const n of el.querySelectorAll<HTMLElement>('.rows .row[data-task], .rows .row[data-subtask]')) {
      const k = n.dataset.subtask ?? n.dataset.task!, h = n.offsetHeight;
      if (h && (sizes.get(k) ?? rowH) !== h) {
        sizes.set(k, h);
        moved = true;
      }
    }
    let end = el.getBoundingClientRect().top + el.clientTop - el.scrollTop;
    for (const n of el.querySelectorAll<HTMLElement>('.rows[data-g]')) {
      const r = n.getBoundingClientRect(), gap = Math.round(r.top - end);
      end = r.bottom;
      if (gap !== (groupGaps.get(n.dataset.g!) ?? GAP)) {
        groupGaps.set(n.dataset.g!, gap);
        moved = true;
      }
    }
    if (moved) remeasure((n) => n + 1);
  });
  const filtered = filterCount(ui.filters) > 0 || !!ui.tag;
  const total = gs.reduce((n, g) => n + g.items.length, 0);
  const shown = useLoadState(!loading);
  useLayoutEffect(() => {
    const s = prunePicks({ picked: ui.picked, anchor: ui.pickAnchor }, (k) => {
      const { task, sub } = parseKey(k), t = m.task(task);
      return !!t && (sub === undefined || sub < t.checklist.length);
    });
    if (s.picked !== ui.picked) setUI({ picked: s.picked, pickAnchor: s.anchor });
  });
  return (
    <section className="view tv">
      <div className="vh" onClick={(e) => (e.target === e.currentTarget || (e.target as Element).matches('.sp, .vh-div') ? deselect() : undefined)}>
        {ui.project && m.project(ui.project) ? (
          <span className="vt crumbs">
            <button className="crumb" onClick={() => setUI({ project: null })}>{t('tasks.title')}</button>
            <span className="crumb-sep">{I.right}</span>
            <span className="crumb-cur">
              <button className="pj-ib" aria-label={t('tasks.changeIcon')} onClick={(e) => openIconPicker(ui.project!, e.currentTarget)}>
                <ProjectIcon c={m.project(ui.project)!.color} icon={m.project(ui.project)!.icon} size={16} />
              </button>
              <span>{m.project(ui.project)!.name}</span>
            </span>
          </span>
        ) : (
          <span className="vt">{t('tasks.title')}</span>
        )}
        <span className="vh-div" />
        <button className={`btn ghost fbtn ${filtered ? 'on' : ''}`} title={`${t('tasks.filter')}  F`} onClick={openFilters}>
          <span>{I.filter}</span><span className="vh-l">{t('tasks.filter')}</span>
          {filtered ? <span className="badge">{filterCount(ui.filters) + (ui.tag ? 1 : 0)}</span> : null}
        </button>
        <span className="sp" />
        <div className="seg" role="radiogroup" aria-label={t('tasks.layout')}>
          {(['list', 'board'] as const).map((l) => (
            <button key={l} role="radio" aria-checked={ui.layout === l} className={ui.layout === l ? 'on' : ''} title={keyText(`${t(l === 'list' ? 'tasks.layout.list' : 'tasks.layout.board')}  ⌘B`)} onClick={() => setUI({ layout: l })}>
              {t(l === 'list' ? 'tasks.layout.list' : 'tasks.layout.board')}
            </button>
          ))}
        </div>
        <button className={`btn ghost dispbtn ${ui.layers.some((x) => x.type === 'display') ? 'on' : ''}`} title={t('tasks.display.options')} onClick={(e) => openDisplay(e.currentTarget.getBoundingClientRect())}>
          <span>{I.sliders}</span><span className="vh-l">{t('tasks.display')}</span>
        </button>
      </div>
      {ui.project ? null : <ProjectTabs />}
      <FilterBar />
      {shown === 'loading' ? (
        <Skeleton />
      ) : shown === 'offline' ? (
        <div className="tl">
          <Offline what="tasks" />
        </div>
      ) : !total && !(ui.showEmpty && gs.length) && allHidden(m, ui) ? (
        <div className="tl">
          <div className="empty-state">
            <span className="es-ic" aria-hidden="true">
              {I.eyeOff}
            </span>
            <b>{t('tasks.empty.allHidden')}</b>
            <span>{t('tasks.empty.allHiddenHint')}</span>
            <button className="btn" onClick={() => setUI({ hidden: [] })}>
              {t('tasks.empty.showAll')}
            </button>
          </div>
          <HiddenTray />
        </div>
      ) : ui.layout === 'board' ? (
        <Board groups={gs} />
      ) : (
        <div
          ref={listRef}
          className={`tl ${ui.picked.length ? 'picking' : ''}`}
          style={{ '--cols': cols } as CSSProperties}
          onClick={(e) => {
            if (!(e.target as Element).closest('.row, .gh, button, input, textarea')) deselect();
          }}
        >
          {total || ui.showEmpty ? (
            <GroupList gs={gs} block={(g) => blocks.get(g.key)!} />
          ) : hiddenStatuses(m, ui).length ? null : filtered ? (
            <div className="empty-state">
              <b>{t('tasks.empty.noMatch')}</b>
              <span>{t('tasks.empty.noMatchHint')}</span>
              <button className="btn" onClick={() => setUI({ filters: NO_FILTERS, tag: null })}>
                {t('tasks.empty.clearFilters')}
              </button>
            </div>
          ) : (
            <div className="empty-state">
              <b>{m.project(ui.project || overviewTab(m, ui)) ? t('tasks.empty.noneIn', { project: m.project(ui.project || overviewTab(m, ui))!.name }) : t('tasks.empty.none')}</b>
              <span>{t('tasks.empty.hint')}</span>
              <button className="btn pri" onClick={() => openQuick()}>
                {t('tasks.newTask')} <kbd>N</kbd>
              </button>
            </div>
          )}
          <GettingStarted />
          <HiddenTray />
        </div>
      )}
      <BulkBar />
    </section>
  );
}
