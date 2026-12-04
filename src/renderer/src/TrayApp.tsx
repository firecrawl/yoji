// The menu bar dropdown, ported from drawMdrop().
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { dur, nowMin, range, tshort } from '../../shared/time';
import { useShortcut } from './config';
import { run, useModel } from './data';
import { Dot, I } from './icons';
import { overdueInView } from '../../shared/tasksModel';
import { savedTasksScope } from './tasksScope';
import { bridge, shortcutText } from './platform';
import { useT } from '../../shared/i18n/react';

export function TrayApp(): ReactElement {
  const m = useModel();
  const quick = shortcutText(useShortcut());
  const t = useT();
  const [, setTick] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const iv = setInterval(() => setTick((n) => n + 1), 30000);
    const onFocus = () => setTick((n) => n + 1);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(iv);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
  useLayoutEffect(() => {
    if (box.current) bridge.resizeWindow(Math.ceil(box.current.getBoundingClientRect().height));
  });

  const { cur, next, today } = m.curNext(), nm = nowMin();
  const later = today.filter((b) => b.start > nm && b !== next), oc = overdueInView(m, savedTasksScope()).length;
  const go = (id: string) => bridge.openMain({ type: 'openSession', id });
  return (
    <div className="mdrop" ref={box}>
      {cur ? (
        <>
          <div className="md-sec">
            <span>{t('shell.tray.now', { range: range(cur.start, cur.end) })}</span>
            <span>{t('shell.tray.left', { time: dur(cur.end - nm) })}</span>
          </div>
          <div className="md-now">
            <div className="t">
              <Dot c={m.sessionColor(cur)} />
              {m.sessionName(cur)}
            </div>
            <div className="md-bar">
              <i style={{ width: `${(((nm - cur.start) / (cur.end - cur.start)) * 100).toFixed(1)}%`, background: m.sessionColor(cur) }} />
            </div>
          </div>
          {m.tasksIn(cur).map((task) => (
            <div key={task._id} className={`md-task ${task.status === 'done' ? 'done' : ''}`} style={{ '--c': m.sessionColor(cur) } as CSSProperties}>
              <span
                className={`cb ${task.status === 'done' ? 'on' : ''}`}
                title={t('shell.keys.markDone')}
                onClick={() =>
                  void run({ kind: 'setStatus', ids: [task._id], status: task.status === 'done' ? 'todo' : 'done' }).then(
                    (r) => bridge.shareUndo(r.undo),
                    () => undefined,
                  )
                }
              />
              <span>{task.title}</span>
            </div>
          ))}
        </>
      ) : null}
      {next ? (
        <>
          <div className="md-sec">
            <span>{t('shell.tray.next')}</span>
            <span>{tshort(next.start)}</span>
          </div>
          <div className="md-item" onClick={() => go(next._id)}>
            <Dot c={m.sessionColor(next)} />
            {m.sessionName(next)}
            <span className="r">{dur(next.end - next.start)}</span>
          </div>
        </>
      ) : null}
      {later.length ? (
        <>
          <div className="md-sec">
            <span>{t('shell.tray.later')}</span>
          </div>
          {later.map((b) => (
            <div key={b._id} className="md-item" onClick={() => go(b._id)}>
              <Dot c={m.sessionColor(b)} />
              {m.sessionName(b)}
              <span className="r">{tshort(b.start)}</span>
            </div>
          ))}
        </>
      ) : null}
      {!cur && !next ? (
        <>
          <div className="md-sec">
            <span>{t('time.today')}</span>
          </div>
          <div className="md-item" style={{ color: 'var(--text-2)' }}>
            {t('shell.tray.free')}
          </div>
        </>
      ) : null}
      <div className="md-sep" />
      {oc ? (
        <div className="md-item over" onClick={() => bridge.openMain({ type: 'revealOverdue' })}>
          {I.clock}
          {t('shell.tray.overdueTasks', { count: oc })}
          <span className="r">{t('shell.tray.show')}</span>
        </div>
      ) : null}
      <div className="md-item" onClick={() => bridge.openQuickAdd()}>
        {I.plus}{t('shell.tray.newTask')}<span className="r">{quick}</span>
      </div>
      <div className="md-item" onClick={() => bridge.openMain()}>
        {I.list}{t('shell.tray.open')}
      </div>
    </div>
  );
}
