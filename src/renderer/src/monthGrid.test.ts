import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setWeekStart } from '../../shared/time';
import { entryDay, firstOf, gridDays, gridStep, monthShift } from './MonthGrid';

afterEach(() => setWeekStart(false));

describe('the month calendar in the date pickers', () => {
  it('always shows six weeks from the start of the week holding the first', () => {
    const days = gridDays('2026-12-14');
    expect(days).toHaveLength(42);
    expect(days[0]).toBe('2026-11-30');
    expect(days.at(-1)).toBe('2027-01-10');
    setWeekStart(true);
    expect(gridDays('2026-12-14')[0]).toBe('2026-11-29');
  });

  it('moves a month on to the same day, or the last day of a shorter month', () => {
    expect(monthShift('2026-12-14', 1)).toBe('2027-01-14');
    expect(monthShift('2026-12-14', -1)).toBe('2026-11-14');
    expect(monthShift('2027-01-31', 1)).toBe('2027-02-28');
    expect(firstOf('2027-02-28')).toBe('2027-02-01');
  });

  it('moves the lit day with the arrows, Home and End, PageUp and PageDown, and [ and ]', () => {
    expect(gridStep('ArrowRight', '2026-12-14')).toBe('2026-12-15');
    expect(gridStep('ArrowLeft', '2026-12-01')).toBe('2026-11-30');
    expect(gridStep('ArrowDown', '2026-12-28')).toBe('2027-01-04');
    expect(gridStep('ArrowUp', '2026-12-14')).toBe('2026-12-07');
    expect(gridStep('Home', '2026-12-17')).toBe('2026-12-14');
    expect(gridStep('End', '2026-12-17')).toBe('2026-12-20');
    expect(gridStep(']', '2026-12-17')).toBe('2027-01-17');
    expect(gridStep('PageDown', '2026-12-17')).toBe('2027-01-17');
    expect(gridStep('[', '2026-12-17')).toBe('2026-11-17');
    expect(gridStep('PageUp', '2026-12-17')).toBe('2026-11-17');
    expect(gridStep('a', '2026-12-17')).toBeNull();
  });

  it('hands the keyboard back to the rows on the arrow up from the first week', () => {
    expect(gridStep('ArrowUp', '2026-12-03')).toBe('back');
    expect(gridStep('ArrowUp', '2026-12-07')).toBe('2026-11-30');
  });

  it('comes into the grid on the picked day, else today, else the first of the month shown', () => {
    expect(entryDay('2026-12-01', '2026-12-20', '2026-12-14')).toBe('2026-12-20');
    expect(entryDay('2026-12-01', '2027-03-02', '2026-12-14')).toBe('2026-12-14');
    expect(entryDay('2027-01-01', null, '2026-12-14')).toBe('2027-01-01');
  });

  it('beside the options, hands the keyboard back on the arrow left from the first column', () => {
    expect(gridStep('ArrowLeft', '2026-12-14', true)).toBe('back');
    expect(gridStep('ArrowLeft', '2026-12-15', true)).toBe('2026-12-14');
    expect(gridStep('ArrowLeft', '2026-12-14')).toBe('2026-12-13');
  });
});

describe("the calendar's day states", () => {
  const css = readFileSync(resolve(__dirname, 'styles.css'), 'utf8');
  const body = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.trim() === sel).map((m) => m[2]!).join(';');
  const bg = (sel: string) => /background:([^;]+)/.exec(body(sel))?.[1] ?? null;

  it('fills the selected day, the lit day and nothing for today, each differently, with no pointer-only fill', () => {
    expect(bg('.mcal-day.today')).toBeNull();
    expect(body('.mcal-day.today')).toContain('font-weight:600');
    expect(body('.mcal-day.today::after')).toContain('border-radius:50%');
    expect(bg('.mcal-day.on')).toBe('var(--sec)');
    expect(bg('.mcal-day.sel')).toBe('var(--text)');
    expect(new Set([bg('.mcal-day.on'), bg('.mcal-day.sel'), bg('.mcal-day.sel.on')]).size).toBe(3);
    expect(css).not.toMatch(/\.mcal-day:hover/);
  });

  it('keeps the days free of pink, rings and edge bars', () => {
    const all = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /\.mcal-day/.test(m[1]!)).map((m) => m[2]!).join(';');
    expect(all).not.toMatch(/--acc|box-shadow|outline:[^0]|border-left/);
  });
});
