// The bar over the picked rows, in the list and on a task page with its subtasks picked.
import { useEffect, type ReactElement, type ReactNode } from 'react';
import { useT } from '../../shared/i18n/react';
import { clearPicks, delSel, pickAt, pickedRows, toggleDone } from './actions';
import { useModel } from './data';
import { I, StatusIcon } from './icons';
import { keyCap } from './platform';
import { closeTop, getUI, pushLayer, removeLayer, topLayer, useUI } from './store';

/** The picked rows' menu under More, opened above the button; More again closes it. */
export function openBulkMenu(el: HTMLElement): void {
  const top = topLayer();
  if (top?.type === 'ctx' && top.el === el) return void closeTop();
  while (topLayer()) closeTop();
  const r = el.getBoundingClientRect();
  pushLayer({ kind: 'popover', type: 'ctx', x: r.left, y: r.top - 4, bulk: true, el });
}

/**
 * Floats over the list while rows are picked: the count, the actions used most (Status, Date, Done, Delete), More for
 * the rest, and the clear button. Each action's key shows in its tooltip, and every key works on the picks whether or
 * not its action is on the bar. Every action is one undoable step.
 */
export function BulkBar(): ReactElement | null {
  const ui = useUI(), m = useModel(), t = useT();
  const none = !ui.picked.length;
  useEffect(() => {
    if (none) for (const l of getUI().layers) if (l.type === 'ctx' && l.bulk) removeLayer(l.key);
  }, [none]);
  if (none) return null;
  const { tasks, subs } = pickedRows(ui, m);
  const allDone = tasks.every((x) => x.status === 'done') && subs.every((x) => x.t.checklist[x.i]?.done);
  const b = (o: { cls?: string; icon: ReactNode; label?: string; name: string; keys: string[]; run: (el: HTMLElement) => void }) => (
    <button
      type="button"
      className={o.cls}
      aria-label={o.label ? undefined : o.name}
      aria-keyshortcuts={o.keys.length ? o.keys.join(' ') : undefined}
      onClick={(e) => o.run(e.currentTarget)}
    >
      {o.icon}
      {o.label ? <span className="lab">{o.label}</span> : null}
      <span className="bulk-tip" aria-hidden="true">
        {o.name}
        {o.keys.length ? <span className="k">{o.keys.map(keyCap).join(' ')}</span> : null}
      </span>
    </button>
  );
  return (
    <div className="bulk" role="toolbar" aria-label={t('tasks.bulk')}>
      <span className="cnt">{t('tasks.bulk.selected', { count: ui.picked.length })}</span>
      <span className="sepv" />
      {b({ icon: <StatusIcon s="todo" />, label: t('tasks.statusLabel'), name: t('tasks.statusLabel'), keys: ['S'], run: (el) => pickAt('status', el) })}
      {b({ icon: I.cal, label: t('tasks.date'), name: t('tasks.date'), keys: ['⇧D'], run: (el) => pickAt('when', el) })}
      {b({ icon: I.check, label: t(allDone ? 'tasks.menu.reopen' : 'tasks.bulk.done'), name: t(allDone ? 'tasks.menu.reopen' : 'tasks.cmd.markDone'), keys: allDone ? [] : ['S', 'D'], run: toggleDone })}
      {b({ cls: 'danger', icon: I.trash, label: t('settings.delete'), name: t('settings.delete'), keys: ['⌘⌫'], run: delSel })}
      {b({ cls: 'ic more', icon: I.dots, name: t('tasks.bulk.more'), keys: [], run: openBulkMenu })}
      <span className="sepv" />
      {b({ cls: 'ic bx', icon: I.x, name: t('tasks.bulk.clear'), keys: ['esc'], run: clearPicks })}
    </div>
  );
}
