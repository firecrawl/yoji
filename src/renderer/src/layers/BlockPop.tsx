// The session popover, ported from openBlockPop(), drawBlockPop(), drawSugg() and pickSugg().
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { parseClock, planSubtaskOn, sessionSuggestions, suggestionNote, typedTask, type Suggestion } from '../../../shared/calendar';
import { parseLen } from '../../../shared/parse';
import { dayLabel, dayTime, dur, longDate, range, blockTime, trunc } from '../../../shared/time';
import { idOf, PREFIX, STATUS_KEY, type Task } from '../../../shared/types';
import { useT } from '../../../shared/i18n/react';
import { Rich } from './SettingsLanguage';
import { delSel, revealTask, toggleTaskDone, touchDraft } from '../actions';
import { finished, subtaskStatus, taskProgress, toggledSubtask } from '../../../shared/tasksModel';
import { act, getModel, run, useModel } from '../data';
import { I, StatusIcon } from '../icons';
import { removeLayer, setUI, toast, useUI } from '../store';
import { CalendarChoice } from './CalendarChoice';
import { openChild, openSubtask } from '../TaskSubtasks';
import { Calendar } from '../DatePicker';

type Sugg = { s: Suggestion } | { create: string };

type Step = { v: number; label: string; sub?: string };

/** A value in the session's time row: click it to type one ("930", "2pm", "14:30", or "90m" for a length) or pick a step from the list. Enter or Tab commits, Esc cancels. */
function TimeField({ text, label, value, steps, parse, onCommit, className = '' }: { text: string; label: string; value: number; steps: Step[]; parse: (s: string) => number | null; onCommit: (v: number) => void; className?: string }): ReactElement {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const [hi, setHi] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const live = useRef(false);
  const editing = draft !== null;
  const guess = draft ? parse(draft) : null;
  const near = steps.reduce((a, x, i) => (Math.abs(x.v - (guess ?? value)) < Math.abs(steps[a].v - (guess ?? value)) ? i : a), 0);
  const on = hi >= 0 ? hi : steps[near]?.v === guess ? near : -1;

  useLayoutEffect(() => {
    if (!editing || !input.current) return;
    live.current = true;
    input.current.focus();
    input.current.select();
    const r = input.current.getBoundingClientRect();
    setPos({ left: r.left - 6, top: r.bottom + 4 });
  }, [editing]);
  useLayoutEffect(() => {
    const el = list.current?.children[hi >= 0 ? hi : near] as HTMLElement | undefined;
    if (el && list.current) list.current.scrollTop = el.offsetTop - list.current.clientHeight / 2 + el.offsetHeight / 2;
  }, [pos, hi, near]);

  const finish = (v: number | null) => {
    if (!live.current) return;
    live.current = false;
    setDraft(null);
    setHi(-1);
    setPos(null);
    if (v != null && v !== value) onCommit(v);
  };
  const chosen = () => (hi >= 0 ? steps[hi].v : draft ? parse(draft) : null);

  if (!editing)
    return (
      <button type="button" className={`bp-tv ${className}`} title={t('tasks.session.change', { name: label })} aria-label={t('tasks.quick.chipValue', { name: label, value: text })} onClick={() => setDraft(text)}>
        {text}
      </button>
    );
  return (
    <>
      <input
        ref={input}
        className={`bp-tin ${className}`}
        aria-label={label}
        spellCheck={false}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setHi(-1);
        }}
        onBlur={() => finish(chosen())}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            finish(null);
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            if (e.key === 'Enter') e.preventDefault();
            e.stopPropagation();
            finish(chosen());
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const from = on >= 0 ? on : near;
            setHi(Math.max(0, Math.min(steps.length - 1, from + (e.key === 'ArrowDown' ? 1 : -1))));
          }
        }}
      />
      {pos ? (
        <div className="pop bp-steps" ref={list} style={pos} role="listbox" aria-label={label}>
          {steps.map((x, i) => (
            <div key={x.v} role="option" aria-selected={i === on} className={`opt ${i === on ? 'on' : ''} ${x.v === value ? 'cur' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => finish(x.v)}>
              <span className="lab">{x.label}</span>
              {x.sub ? <span className="sub">{x.sub}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480];

export function Cb({ t: task, style }: { t: Task; style?: CSSProperties }): ReactElement {
  const t = useT();
  return (
  <span
    className={`cb ${task.status === 'done' ? 'on' : ''}`}
    data-cb={task._id}
    title={`${t('tasks.cmd.markDone')}  D`}
    style={style}
    onClick={(e) => {
      e.stopPropagation();
      toggleTaskDone(task._id);
    }}
  />
  );
}

export function BlockPop({ id, focus, layerKey }: { id: string; focus?: 'title' | 'add'; layerKey: number }): ReactElement | null {
  const t = useT();
  const m = useModel();
  const { page, moving } = useUI();
  const stored = m.session(id);
  const b = stored && moving?.id === id ? { ...stored, day: moving.day, start: moving.start, end: moving.end } : stored;
  const box = useRef<HTMLDivElement>(null);
  const titleEl = useRef<HTMLInputElement>(null);
  const addEl = useRef<HTMLInputElement>(null);
  const ts = b ? m.tasksIn(b) : [];
  const isSolo = !!b && m.solo(b);
  const t0 = isSolo ? ts[0] : undefined;
  const nameValue = b ? (t0 ? t0.title : b.title) : '';
  const [title, setTitle] = useState(nameValue);
  const [q, setQ] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [si, setSi] = useState(0);
  const [dateOpen, setDateOpen] = useState(false);
  const dateEl = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!b) removeLayer(layerKey);
  }, [b, layerKey]);
  useEffect(() => {
    if (document.activeElement !== titleEl.current) setTitle(nameValue);
  }, [nameValue]);
  useEffect(() => {
    if (focus === 'title') titleEl.current?.focus();
    if (focus === 'add') addEl.current?.focus();
  }, [focus]);

  const position = useCallback(() => {
    const el = document.querySelector(`.blk[data-block="${id}"], .mv-ev[data-block="${id}"]`), bx = box.current;
    if (!bx) return;
    if (!el || page !== 'cal') {
      bx.style.visibility = 'hidden';
      return;
    }
    bx.style.visibility = '';
    const r = el.getBoundingClientRect(), w = bx.offsetWidth, h = bx.offsetHeight;
    let x = r.right + 10;
    if (x + w > innerWidth - 12) x = r.left - w - 10;
    x = Math.max(12, x);
    const y = Math.min(Math.max(48, r.top), innerHeight - h - 12);
    bx.style.left = x + 'px';
    bx.style.top = y + 'px';
  }, [id, page]);

  useLayoutEffect(position);
  useEffect(() => {
    const sc = document.querySelector('.scroll');
    sc?.addEventListener('scroll', position);
    window.addEventListener('resize', position);
    return () => {
      sc?.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
    };
  }, [position]);

  if (!b) return null;
  const c = m.sessionColor(b), L = b.end - b.start;
  const allDone = ts.length > 0 && ts.every((task) => task.status === 'done');
  const curTag = b.tag || (t0 && t0.tags[0]) || null;

  const sugg: Sugg[] = addOpen ? [...sessionSuggestions(m, q, { title: m.sessionName(b), sessionId: b._id, day: b.day, subtasks: true }).map((x) => ({ s: x })), ...(q ? [{ create: q }] : [])] : [];

  const move = (day: string, start: number, end: number) => {
    const s = getModel().session(id);
    if (!s || (s.day === day && s.start === start && s.end === end)) return;
    touchDraft(id);
    void act(
      { kind: 'moveSession', id, day, start, end },
      <>
        {trunc(getModel().sessionName(s), 26)} → <b>{dayTime(dayLabel(day), range(start, end))}</b>
      </>,
    );
  };
  const startSteps = Array.from({ length: 96 }, (_, i) => ({ v: i * 15, label: blockTime(i * 15) }));
  const endSteps = Array.from({ length: Math.floor((1440 - b.start) / 15) }, (_, i) => b.start + (i + 1) * 15).map((v) => ({ v, label: blockTime(v), sub: dur(v - b.start) }));
  const lenSteps = LENGTHS.filter((d) => b.start + d <= 1440).map((d) => ({ v: d, label: dur(d) }));
  const at = si < sugg.length ? si : 0;

  const pickSugg = (it: Sugg | undefined) => {
    const s = getModel().session(id);
    if (!it || !s) return;
    setQ('');
    setSi(0);
    const where = trunc(getModel().sessionName(s), 24);
    if ('s' in it && it.s.index != null) {
      const task = getModel().task(it.s.task._id), item = task?.checklist[it.s.index];
      if (task && item)
        void act(
          { kind: 'updateTask', id: task._id, patch: { checklist: planSubtaskOn(task.checklist, it.s.index, s.day) } },
          <>
            <Rich text={t('tasks.session.planned', { date: longDate(s.day) })} parts={{ title: <b>{trunc(item.text, 30)}</b> }} />
          </>,
        );
    } else if ('s' in it)
      void act(
        { kind: 'attach', id: it.s.task._id, sessionId: id },
        <>
          <Rich text={t('tasks.session.tagged', { session: where })} parts={{ title: <b>{trunc(it.s.task.title, 30)}</b> }} />
        </>,
      );
    else {
      const num = getModel().nextNum;
      void act({ kind: 'createTask', task: typedTask(it.create, getModel()), sessionId: id });
      toast(
        <>
          <Rich text={t('tasks.session.created', { session: where })} parts={{ id: <span className="id">{`${PREFIX}-${num}`}</span> }} />
        </>,
        true,
      );
    }
    addEl.current?.focus();
  };

  const planSubtask = (task: Task, index: number) => {
    const current = getModel().task(task._id);
    if (!current || !b) return;
    const date = current.checklist[index]?.date === b.day ? undefined : b.day;
    void act({ kind: 'updateTask', id: task._id, patch: { checklist: current.checklist.map((item, i) => {
      if (i !== index) return item;
      const next = { ...item };
      if (date) next.date = date;
      else delete next.date;
      return next;
    }) } });
  };

  return (
    <div className="pop bpop" ref={box} style={{ visibility: 'hidden' }}>
      <div className="bp-h">
        {ts.length ? (
          <span
            className={`cb ${allDone ? 'on' : ''}`}
            style={{ '--c': c } as CSSProperties}
            title={`${isSolo ? t('tasks.cmd.markDone') : t('tasks.session.markAllDone')}  D`}
            onClick={() => void act({ kind: 'setStatus', ids: ts.map((task) => task._id), status: allDone ? 'todo' : 'done' })}
          />
        ) : (
          <span className="sw" style={{ background: c }} />
        )}
        <input
          ref={titleEl}
          placeholder={isSolo ? t('tasks.session.taskName') : ts.length ? t('tasks.session.name') : t('tasks.session.new')}
          value={title}
          spellCheck={false}
          onChange={(e) => {
            setTitle(e.target.value);
            void run({ kind: 'renameSession', id, title: e.target.value }).catch(() => undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addEl.current?.focus();
            }
          }}
        />
      </div>
      {ts.length ? (
        <div className="bp-sub">
          {t0 ? (
            <>
              <span className="id">{idOf(t0)}</span> · {t(STATUS_KEY[t0.status])}
            </>
          ) : (
            t('tasks.session.summary', { count: ts.length, done: ts.filter((task) => task.status === 'done').length })
          )}
        </div>
      ) : null}
      <CalendarChoice sessionId={id} title={title} />
      <div className="bp-sep" />
      <div className="bp-row">
        {I.clock}
        <div className="bp-time">
          <TimeField text={blockTime(b.start)} label={t('tasks.session.start')} value={b.start} steps={startSteps} parse={(s) => parseClock(s, b.start)} onCommit={(v) => {
            const st = Math.max(0, Math.min(v, 1440 - L));
            move(b.day, st, st + L);
          }} />
          <span className="arr">→</span>
          <TimeField text={blockTime(b.end)} label={t('tasks.session.end')} value={b.end} steps={endSteps} parse={(s) => parseClock(s, b.end, b.start)} onCommit={(v) => move(b.day, b.start, Math.min(1440, v))} />
          <div>
            <button ref={dateEl} type="button" className="bp-date" title={t('tasks.session.changeDate')} aria-haspopup="dialog" aria-expanded={dateOpen} onClick={() => setDateOpen((o) => !o)}>
              {longDate(b.day)}
            </button>
          </div>
          {dateOpen && dateEl.current ? (
            <Calendar
              anchor={dateEl.current}
              value={b.day}
              container={box.current}
              required
              onPick={(k) => {
                setDateOpen(false);
                if (k) move(k, b.start, b.end);
              }}
              onClose={() => setDateOpen(false)}
            />
          ) : null}
        </div>
        <span className="sp" />
        <TimeField className="len" text={dur(L)} label={t('tasks.length')} value={L} steps={lenSteps} parse={(s) => parseLen(s)} onCommit={(d) => move(b.day, b.start, Math.min(1440, b.start + d))} />
      </div>
      <div className="bp-sep" />
      <div className="bp-lab">
        <span>{isSolo ? t('tasks.session.solo') : t('tasks.session.tasks')}</span>
      </div>
      {isSolo
        ? null
        : ts.map((task) => {
            const over = m.overdue(task);
            return (
              <div key={task._id} className={`bp-task ${task.status === 'done' ? 'done' : ''}`} data-task={task._id} data-prop="status" data-prop-for={task._id} style={{ '--c': m.tcolor(task) } as CSSProperties}>
                <Cb t={task} />
                <span className="t" onClick={() => revealTask(getModel().task(task._id))}>
                  {task.title}
                </span>
                {over ? <span style={{ fontSize: 12, color: 'var(--orange)' }}>{t('tasks.session.overdue')}</span> : null}
                <button
                  className="x"
                  title={t('tasks.session.remove')}
                  onClick={() =>
                    void act(
                      { kind: 'detach', id: task._id },
                      <>
                        <b>{trunc(task.title, 30)}</b> → {t('tasks.group.unscheduled')}
                      </>,
                    )
                  }
                >
                  {I.x}
                </button>
              </div>
            );
          })}
      {ts.some((task) => taskProgress(m, task).total) ? (
        <>
          <div className="bp-sublab">{t('tasks.subtasks')} <span>{ts.reduce((n, task) => n + taskProgress(m, task).done, 0)}/{ts.reduce((n, task) => n + taskProgress(m, task).total, 0)}</span></div>
          {ts.flatMap((task) => m.children(task._id).filter((c) => !ts.includes(c)).map((c) => {
            const day = m.sessionOf(c)?.day ?? c.day, on = day === b.day;
            return (
              <div key={c._id} className={`bp-subtask ${finished(c) ? 'done' : ''}`}>
                <button type="button" role="checkbox" aria-checked={finished(c)} aria-label={t(finished(c) ? 'tasks.session.reopenItem' : 'tasks.session.completeItem', { title: c.title })} onClick={() => toggleTaskDone(c._id)}><StatusIcon s={c.status} /></button>
                <button type="button" className="bp-subtext" title={t('tasks.session.open', { title: c.title })} onClick={() => openChild(c)}>{c.title}</button>
                <button type="button" className={`bp-plan ${on ? 'on' : ''}`} title={on ? t('tasks.session.offCalendar') : t('tasks.session.addOn', { date: longDate(b.day) })} onClick={() => void act(on ? { kind: 'unschedule', id: c._id } : { kind: 'setDay', id: c._id, day: b.day })}>{on ? t('tasks.session.scheduled') : t('tasks.schedule')}</button>
              </div>
            );
          }))}
          {ts.flatMap((task) => task.checklist.map((item, index) => (
            <div key={`${task._id}:${index}`} className={`bp-subtask ${item.done ? 'done' : ''}`}>
              <button type="button" role="checkbox" aria-checked={item.done} aria-label={t(item.done ? 'tasks.session.reopenItem' : 'tasks.session.completeItem', { title: item.text })} onClick={() => {
                const current = getModel().task(task._id);
                if (current) void act({ kind: 'updateTask', id: task._id, patch: { checklist: current.checklist.map((x, i) => i === index ? toggledSubtask(x) : x) } });
              }}><StatusIcon s={subtaskStatus(item)} /></button>
              <button type="button" className="bp-subtext" title={t('tasks.session.open', { title: item.text })} onClick={() => openSubtask(task._id, index)}>{item.text}</button>
              <button type="button" className={`bp-plan ${item.date === b.day ? 'on' : ''}`} title={item.date === b.day ? t('tasks.session.offCalendar') : t('tasks.session.addOn', { date: longDate(b.day) })} onClick={() => planSubtask(task, index)}>{item.date === b.day ? t('tasks.session.scheduled') : t('tasks.schedule')}</button>
            </div>
          ))) }
        </>
      ) : null}
      <div className="bp-add">
        {I.plus}
        <input
          ref={addEl}
          placeholder={t('tasks.session.addHint')}
          spellCheck={false}
          value={q}
          onFocus={() => setAddOpen(true)}
          onBlur={() =>
            // As in the mockup: wait a beat so a click that starts the blur still lands.
            setTimeout(() => {
              if (document.activeElement !== addEl.current) setAddOpen(false);
            }, 120)
          }
          onChange={(e) => {
            setQ(e.target.value);
            setSi(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSi(Math.min(sugg.length - 1, at + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSi(Math.max(0, at - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pickSugg(sugg[at]);
            }
          }}
        />
      </div>
      <div className="sugg">
        {sugg.map((it, i) =>
          's' in it ? (
            <div key={`${it.s.task._id}:${it.s.index ?? ''}`} className={`opt ${i === at ? 'on' : ''}`} onMouseDown={(e) => e.preventDefault()} onMouseMove={() => i !== at && setSi(i)} onClick={() => pickSugg(it)}>
              <StatusIcon s={it.s.index == null ? it.s.task.status : 'todo'} />
              {it.s.index == null ? (
                <span className="lab">{it.s.task.title}</span>
              ) : (
                <span className="lab">
                  {it.s.task.checklist[it.s.index]?.text}
                  <span className="par"> · {it.s.task.title}</span>
                </span>
              )}
              <span className="sub" style={it.s.index == null && m.overdue(it.s.task) ? { color: 'var(--orange)' } : undefined}>
                {it.s.index == null ? suggestionNote(m, it.s.task) : t('tasks.session.subtaskNote')}
              </span>
            </div>
          ) : (
            <div key="create" className={`opt ${i === at ? 'on' : ''}`} onMouseDown={(e) => e.preventDefault()} onMouseMove={() => i !== at && setSi(i)} onClick={() => pickSugg(it)}>
              {I.plus}
              <span className="lab">{t('tasks.session.create', { name: it.create })}</span>
              <span className="sub">{t('tasks.session.newTask')}</span>
            </div>
          ),
        )}
      </div>
      <div className="bp-bar">
        {m.tagNames.map((k) => (
          <span
            key={k}
            className={`bp-dot ${curTag === k ? 'on' : ''}`}
            style={{ '--c': m.tagColor(k) } as CSSProperties}
            title={k}
            onClick={() => void act({ kind: 'toggleSessionTag', id, tag: k })}
          >
            <i />
          </span>
        ))}
        <span className="hint">{curTag || t('tasks.noTag')}</span>
        <span className="sp" />
        {t0 ? (
          <button className="linkbtn" onClick={() => revealTask(getModel().task(t0._id))}>
            {t('tasks.session.openTask')}
          </button>
        ) : null}
        <button
          className="linkbtn del"
          onClick={() => {
            setUI({ sel: { kind: 'block', id } });
            delSel();
          }}
        >
          {t('settings.delete')}
        </button>
      </div>
    </div>
  );
}
