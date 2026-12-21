// Date picker: a quiet chip that opens a calendar popover with quick picks.
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { addDays, dayLabel, dkey, dow, todayKey } from '../../shared/time';
import type { DateTone } from '../../shared/rowMeta';
import { I } from './icons';
import { useT } from '../../shared/i18n/react';
import { entryDay, firstOf, gridStep, MonthGrid } from './MonthGrid';

interface Props {
  value: string;
  onChange: (key: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
  tone?: DateTone;
  /** Opens another picker under the chip instead of the calendar popover. */
  onOpen?: (el: HTMLElement) => void;
}

export function DatePicker({ value, onChange, label, placeholder, className = '', tone, onOpen }: Props): ReactElement {
  const t = useT();
  placeholder ??= t('tasks.date.set');
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-value={value}
        className={`dp-chip ${value ? 'set' : ''} ${tone ?? (value && value < todayKey() ? 'over' : '')} ${className}`}
        onClick={(e) => (onOpen ? onOpen(e.currentTarget) : setOpen((o) => !o))}
      >
        {tone === 'late' ? I.calX : I.cal}
        {(value || placeholder) && <span>{value ? dayLabel(value) : placeholder}</span>}
      </button>
      {open && btn.current ? (
        <Calendar
          anchor={btn.current}
          value={value}
          onPick={(k) => {
            onChange(k);
            setOpen(false);
            btn.current?.focus();
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The picker's calendar popover on its own, for a date shown some other way; `container` is where it renders (default the body), and `required` drops Clear date. */
export function Calendar({ anchor, value, onPick, onClose, container, required }: { anchor: HTMLElement; value: string; onPick: (k: string) => void; onClose: () => void; container?: Element | null; required?: boolean }): ReactElement {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const today = todayKey();
  const [focus, setFocus] = useState(value || today);
  const [month, setMonth] = useState(() => firstOf(value || today));
  const [pos, setPos] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect(), w = 280, h = root.current?.offsetHeight ?? 340;
    const top = r.bottom + h + 8 < window.innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6);
    setPos({ left: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)), top });
  }, [anchor]);
  useEffect(() => {
    root.current?.querySelector<HTMLElement>(`[data-day="${focus}"]`)?.focus();
  }, [focus, month]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [anchor, onClose]);

  const quick: [string, string][] = [
    [t('time.today'), today],
    [t('time.tomorrow'), dkey(addDays(new Date(), 1))],
    [t('tasks.quick.nextWeek'), dkey(addDays(new Date(), 7 - dow(new Date())))],
  ];

  return createPortal(
    <div
      ref={root}
      className="pop dp"
      role="dialog"
      aria-label={t('tasks.date.choose')}
      style={pos}
      onKeyDown={(e) => {
        e.stopPropagation();
        const k = e.key;
        if (k === 'Escape') return onClose(), anchor.focus();
        if (k === 'Enter' && (e.target as HTMLElement).dataset.day) return e.preventDefault(), onPick(focus);
        const next = gridStep(k, focus);
        if (next && next !== 'back') {
          e.preventDefault();
          setFocus(next);
          setMonth(firstOf(next));
        }
      }}
    >
      <div className="dp-quick">
        {quick.map(([l, k]) => (
          <button key={l} type="button" className={value === k ? 'on' : ''} onClick={() => onPick(k)}>
            {l}
          </button>
        ))}
      </div>
      <MonthGrid
        month={month}
        at={focus}
        sel={value || null}
        onMonth={(next) => {
          setMonth(next);
          setFocus(entryDay(next, value || null, today));
        }}
        onPick={onPick}
        onHover={(day) => day && setFocus(day)}
      />
      {value && !required ? (
        <div className="dp-foot">
          <button type="button" onClick={() => onPick('')}>
            {t('tasks.when.clear')}
          </button>
        </div>
      ) : null}
    </div>,
    container ?? document.body,
  );
}
