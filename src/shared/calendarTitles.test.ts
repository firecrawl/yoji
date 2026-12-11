import { afterEach, describe, expect, it } from 'vitest';
import { rangeTitle, viewTitles } from './calendar';
import { setLanguage, t, type Lang } from './i18n';
import { addDays, capitalize, isoWeek, longWeekdayMonthDay, monthYear, setWeekStart, weekStartOf } from './time';

/** Digits are tabular in the header, so any run of digits is as wide as any other run of the same length. */
const shape = (s: string) => s.replace(/\d/g, '0');
const LANGS: [Lang, string][] = [['en', 'en'], ['en', 'en-GB'], ['de', 'de'], ['es', 'es'], ['fr', 'fr'], ['ja', 'ja']];

afterEach(() => {
  setLanguage('en');
  setWeekStart(false);
});

describe('calendar header titles', () => {
  it.each(LANGS)('reserves a title of every shape paging can reach (%s, %s)', (lang, tag) => {
    setLanguage(lang, tag);
    for (const sunday of [false, true]) {
      setWeekStart(sunday);
      const reserved = { day: viewTitles('day'), week: viewTitles('week'), month: viewTitles('month') };
      const shapes = { day: new Set(reserved.day.map(shape)), week: new Set(reserved.week.map(shape)), month: new Set(reserved.month.map(shape)) };
      for (let d = new Date(2025, 11, 1); d < new Date(2029, 1, 1); d = addDays(d, 1)) {
        const first = weekStartOf(d), last = addDays(first, 6);
        expect(shapes.week.has(shape(rangeTitle(first, last))), rangeTitle(first, last)).toBe(true);
        expect(shapes.month.has(shape(capitalize(monthYear(d)))), monthYear(d)).toBe(true);
        const day = capitalize(longWeekdayMonthDay(d));
        const padded = d.getDate() < 10 ? capitalize(longWeekdayMonthDay(addDays(d, 7 * Math.ceil((10 - d.getDate()) / 7)))) : day;
        expect(shapes.day.has(shape(padded)), day).toBe(true);
        expect(day.length).toBeLessThanOrEqual(padded.length);
      }
    }
  });

  it('covers the year change: W52, W53 and W1 around New Year 2027', () => {
    setLanguage('en');
    const weeks = [new Date(2026, 11, 21), new Date(2026, 11, 28), new Date(2027, 0, 4)].map((d) => [isoWeek(d), rangeTitle(d, addDays(d, 6))]);
    expect(weeks).toEqual([[52, 'December 2026'], [53, 'Dec 2026 – Jan 2027'], [1, 'January 2027']]);
    expect(viewTitles('week')).toContain('Dec 2026 – Jan 2027');
  });

  it.each(LANGS)('gives every week number the width of the widest (%s, %s)', (lang, tag) => {
    setLanguage(lang, tag);
    const widest = shape(t('calendar.weekNumber', { n: 53 }));
    for (let n = 1; n <= 53; n++) {
      const label = t('calendar.weekNumber', { n });
      expect(n < 10 ? shape(t('calendar.weekNumber', { n: n + 10 })) : shape(label)).toBe(widest);
      expect(label.length).toBeLessThanOrEqual(widest.length);
    }
  });
});
