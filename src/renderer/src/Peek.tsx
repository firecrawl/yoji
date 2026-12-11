// Hold Space over a task to peek at it without opening its page.
import { useLayoutEffect, useState, type ReactElement } from 'react';
import { longDate } from '../../shared/time';
import { idOf, PRIO_KEY, STATUS_KEY } from '../../shared/types';
import { useT } from '../../shared/i18n/react';
import { useModel } from './data';
import { Dot, I, PrioIcon, StatusIcon } from './icons';
import { useUI } from './store';
import { notesText } from '../../shared/documentContent';
import { finished, taskProgress } from '../../shared/tasksModel';

export function Peek(): ReactElement | null {
  const ui = useUI(), m = useModel(), t = useT(), task = m.task(ui.peek);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!task) return setPos(null);
    const r = document.querySelector(`[data-task="${task._id}"]`)?.getBoundingClientRect();
    const w = 380, h = 320;
    if (!r) return setPos({ left: (window.innerWidth - w) / 2, top: 120 });
    const below = r.bottom + h + 12 < window.innerHeight;
    setPos({ left: Math.max(12, Math.min(r.left + 40, window.innerWidth - w - 12)), top: below ? r.bottom + 6 : Math.max(12, r.top - h - 6) });
  }, [task]);
  if (!task || !pos) return null;
  const when = m.whenLabel(task), p = taskProgress(m, task);
  const subs = [
    ...m.children(task._id).map((c) => ({ key: c._id, text: c.title, done: finished(c), date: m.sessionOf(c)?.day ?? c.day ?? c.due })),
    ...task.checklist.map((it, i) => ({ key: String(i), text: it.text, done: it.done, date: it.date })),
  ];
  return (
    <div className="pop peek" style={pos} role="dialog" aria-label={t('tasks.peek.label', { title: task.title })}>
      <div className="peek-id">
        <span className="id">{idOf(task)}</span>
        <span className="sp" />
        <kbd>space</kbd>
      </div>
      <div className="peek-title">{task.title}</div>
      <div className="peek-props">
        <span>
          <StatusIcon s={task.status} />
          {t(STATUS_KEY[task.status])}
        </span>
        {task.priority ? (
          <span>
            <PrioIcon p={task.priority} />
            {t(PRIO_KEY[task.priority])}
          </span>
        ) : null}
        {task.tags.map((k) => (
          <span key={k}>
            <Dot c={m.tagColor(k)} />
            {k}
          </span>
        ))}
        {when ? (
          <span className={m.overdue(task) ? 'over' : ''}>
            {I.cal}
            {when}
          </span>
        ) : null}
      </div>
      {task.notes ? <div className="peek-notes">{notesText(task.notes)}</div> : null}
      {subs.length ? (
        <div className="peek-subs">
          <div className="peek-lab">
            {t('tasks.subtasks')} {p.done}/{p.total}
          </div>
          {subs.slice(0, 5).map((it) => (
            <div key={it.key} className={`peek-sub ${it.done ? 'on' : ''}`}>
              <span className={`cb ${it.done ? 'on' : ''}`} />
              <span className="t">{it.text}</span>
              {it.date ? <span className="d">{longDate(it.date)}</span> : null}
            </div>
          ))}
          {subs.length > 5 ? <div className="peek-more">{t('tasks.peek.more', { count: subs.length - 5 })}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
