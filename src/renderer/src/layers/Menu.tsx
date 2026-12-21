// The mockup's openMenu(): command menu, pickers and the Display menu share it.
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { useModel } from '../data';
import { I } from '../icons';
import { closeTop, type MenuItem, type MenuSpec } from '../store';
import { keyCap } from '../platform';
import { letterOf, RowEnd, useSubmenu } from './Submenu';
import { useT } from '../../../shared/i18n/react';
import { useMonthGrid } from '../MonthGrid';

export function Menu({ spec }: { spec: MenuSpec }): ReactElement {
  useModel(); // re-run items() whenever the data changes
  const t = useT();
  const [q, setQ] = useState(spec.text?.initial ?? '');
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const cur: MenuItem[] = spec.items(q.trim());
  const at = Math.min(idx, Math.max(0, cur.length - 1));
  const sub = useSubmenu({ box, picker: (i) => cur[i]?.submenu, setAt: setIdx, done: closeTop });
  const split = !!spec.calendar && !spec.anchor;
  const grid = useMonthGrid(spec.calendar, q.trim(), { back: () => undefined, done: closeTop }, split);

  useEffect(() => {
    const r = requestAnimationFrame(() => {
      input.current?.focus();
      if (spec.text) input.current?.select();
    });
    return () => cancelAnimationFrame(r);
  }, []);
  useLayoutEffect(() => {
    const el = input.current;
    if (!spec.text || !el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }, [q]);
  useLayoutEffect(() => {
    list.current?.querySelector('.opt.on')?.scrollIntoView({ block: 'nearest' });
  }, [at, q]);
  useEffect(() => {
    cur[at]?.intent?.();
  }, [at, q]);

  const choose = (i: number) => {
    const o = cur[i];
    if (!o) return;
    if (o.submenu) return sub.open(i);
    if (spec.multi) {
      o.run();
      return;
    }
    closeTop();
    o.run();
  };

  const Field = spec.text ? 'textarea' : 'input';
  let last: string | undefined;
  const rows: ReactElement[] = [];
  const opens = cur.some((o) => o.submenu);
  cur.forEach((o, i) => {
    if (o.sec && o.sec !== last) {
      rows.push(
        <div className="sec" key={`s-${i}`}>
          {o.sec}
        </div>,
      );
      last = o.sec;
    }
    const item = sub.item(i);
    rows.push(
      <div className={`opt ${i === at && !grid.on ? 'on' : ''}`} key={i} {...item} onMouseMove={(e) => (grid.leave(e), item.onMouseMove(e))} onClick={() => choose(i)}>
        {o.icon}
        <span className="lab">{o.node ?? o.label}</span>
        {o.sub ? <span className="sub">{o.sub}</span> : null}
        <RowEnd check={spec.multi ? !!o.checked : !!o.current} keys={(o.keys ?? []).map((k, j) => <kbd key={j}>{keyCap(k)}</kbd>)} more={!!o.submenu} moreRoom={opens} />
      </div>,
    );
  });

  const opts =
    (spec.text || (spec.search && !q.trim()) || (spec.empty && !spec.empty(q.trim()))) && !rows.length ? null : (
      <div className="opts" ref={list}>
        {rows.length ? rows : <div className="empty">{spec.empty ? spec.empty(q.trim()) : t('shell.cmd.noMatches')}</div>}
      </div>
    );

  return (
    <>
    <div
      ref={box}
      {...sub.menu}
      className={`pop ck ${spec.anchor ? 'drop' : 'modal'} ${spec.search ? 'search' : ''} ${split ? 'cal-split' : ''}`}
      style={spec.anchor ? { left: spec.anchor.left, top: spec.anchor.top } : spec.width ? { width: spec.width } : undefined}
    >
      {spec.ctx && !spec.anchor ? <div className="ctx">{spec.ctx}</div> : null}
      {spec.search ? <span className="ck-glass">{I.search}</span> : null}
      <Field
        ref={input}
        rows={spec.text ? 1 : undefined}
        className={spec.text ? 'ck-text' : spec.bare ? 'bare' : undefined}
        placeholder={spec.placeholder}
        spellCheck={false}
        value={q}
        onChange={(e) => {
          setQ(spec.text ? e.target.value.replace(/\s*\n\s*/g, ' ') : e.target.value);
          setIdx(0);
        }}
        onKeyDown={(e) => {
          if (grid.key(e)) {
            e.preventDefault();
            e.stopPropagation();
          } else if (spec.calendar && ((e.key === 'ArrowDown' && at >= cur.length - 1) || (e.key === 'ArrowRight' && split && e.currentTarget.selectionStart === q.length))) {
            e.preventDefault();
            grid.enter();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            sub.close();
            setIdx(Math.min(cur.length - 1, at + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            sub.close();
            setIdx(Math.max(0, at - 1));
          } else if (e.key === 'ArrowRight' && sub.has(at) && e.currentTarget.selectionStart === q.length) {
            e.preventDefault();
            sub.open(at);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(at);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeTop();
          } else if (spec.numbers && !q && /^[0-9]$/.test(e.key)) {
            const i = cur.findIndex((o) => o.num === +e.key);
            if (i >= 0) {
              e.preventDefault();
              choose(i);
            }
          } else if (spec.letters && !q && /^[a-z]$/i.test(e.key) && !e.metaKey && !e.ctrlKey) {
            const i = cur.findIndex((o) => letterOf(o) === e.key.toLowerCase());
            if (i >= 0) {
              e.preventDefault();
              choose(i);
            }
          }
        }}
      />
      {spec.chips?.length && !q.trim() ? (
        <div className="ck-chips">
          {spec.chips.map((o) => (
            <button key={o.label} type="button" className="ck-chip" onClick={() => (closeTop(), o.run())}>
              {o.icon}
              {o.label}
              {o.keys?.length ? <span className="k">{o.keys.join('')}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {split ? (
        <div className="ck-cal">
          {opts}
          {grid.view}
        </div>
      ) : (
        <>
          {opts}
          {grid.view}
        </>
      )}
    </div>
    {sub.card}
    </>
  );
}
