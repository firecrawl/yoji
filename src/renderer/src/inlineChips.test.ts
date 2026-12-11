import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAD_END, PAD_START } from '../../shared/agentMentions';

// The chips that sit inside a line of text (an @ task or document, a reply's YJ-n, a title's link, a document's task)
// have room on both sides and between their mark and their words, never make their line taller, and wrap their words
// with the same room above the tallest letter as below the lowest descender, while chips on stacked lines keep at least
// 4px between them. This reads the rules from the app's styles; the sizes come from Inter, measured in the app: "@" is
// .966em wide, a figure space (PAD_START) .648em and a three-per-em space (PAD_END) .333em; capitals are .727em tall,
// and letters, as drawn at 2x with their soft edges, reach .78em above the baseline and .22em below it (the l of
// "Social", the p of "templates").

const css = (file: string) => readFileSync(resolve(__dirname, file), 'utf8');
/** The declarations of the rule whose selector list is exactly `sel`. */
function rule(file: string, sel: string): Record<string, string> {
  const text = css(file), at = text.indexOf('\n' + sel + '{');
  if (at < 0) throw new Error(`no rule ${sel} in ${file}`);
  const body = text.slice(at + sel.length + 2, text.indexOf('}', at));
  return Object.fromEntries(body.split(/;(?![^(]*\))/).filter((d) => d.includes(':')).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));
}
const em = (v: string) => Number(v.replace('em', ''));
const sides = (padding: string) => {
  const [t, r = t, b = t, l = r] = padding.split(/\s+/).map((v) => (v === '0' ? '0px' : v));
  return { t: t!, r: r!, b: b!, l: l! };
};
const AT = 0.966, FIGURE = 0.648, THIRD = 0.333, SHADOW = 2, CAP = 0.727, ASCENT = 0.78, DESCENT = 0.22, GAP = 4;
const px = (v: string, size: number) => (v.endsWith('em') ? em(v) * size : Number(v.replace('px', '')));
/** A line's height in px from its rule's font size and line height (unitless, or px). */
const lineOf = (r: Record<string, string>, size = px(r['font-size']!, 0)) => (/px$/.test(r['line-height']!) ? px(r['line-height']!, size) : Number(r['line-height']) * size);
/**
 * A chip trimmed to its capitals and baseline (text-box), padded `top` and `bottom`, in px: its height, the room between
 * its top edge and the tallest letter, and the room between the lowest descender and its bottom edge.
 */
function pill(r: Record<string, string>, top: string, bottom: string, size: number) {
  expect(r['text-box']).toBe('trim-both cap alphabetic');
  const t = px(top, size), b = px(bottom, size);
  return { height: CAP * size + t + b, above: (CAP - ASCENT) * size + t, below: b - DESCENT * size };
}
/** Equal room above the letters and below the descenders, at least `least` px, and `GAP` px or more to the next line. */
function wraps(p: ReturnType<typeof pill>, line: number, least: number) {
  expect(Math.abs(p.above - p.below)).toBeLessThanOrEqual(0.25);
  expect(Math.min(p.above, p.below)).toBeGreaterThanOrEqual(least);
  expect(line - p.height).toBeGreaterThanOrEqual(GAP);
}

describe('the @ task and document chip', () => {
  const chip = rule('AgentMentions.css', '.ym-chip');
  const mark = rule('AgentMentions.css', '.ym-chip .ym-at::before');
  const sent = rule('AgentMentions.css', '.ym-chip.sent');

  it('takes its room from the pads the box holds, a figure space before the @ and a three-per-em space after the words', () => {
    expect([PAD_START, PAD_END]).toEqual(['\u2007', '\u2004']);
    expect(sent['padding-inline']).toBe('.648em .333em');
  });

  for (const size of [13, 13.5]) {
    it(`has 6 to 8px each side and 4 to 6px between the mark and the words at ${size}px`, () => {
      const markLeft = em(mark.margin!.split(/\s+/)[3]!), markWidth = em(mark.width!);
      const left = (FIGURE + markLeft) * size + SHADOW, right = THIRD * size + SHADOW, gap = (AT - markLeft - markWidth) * size;
      expect(left).toBeGreaterThanOrEqual(6);
      expect(left).toBeLessThanOrEqual(8);
      expect(right).toBeGreaterThanOrEqual(6);
      expect(right).toBeLessThanOrEqual(8);
      expect(gap).toBeGreaterThanOrEqual(4);
      expect(gap).toBeLessThanOrEqual(6);
    });
  }

  it('keeps its line: no line height or font size of its own, and the pill reaches 2px past its words sideways only', () => {
    expect(chip['box-shadow']).toMatch(/^-2px 0 0 color-mix\(.+\),2px 0 0 color-mix\(.+\)$/);
    expect(rule('AgentMentions.css', '.ym-chip.sent:hover')['box-shadow']).toMatch(/^-2px 0 0 color-mix\(.+\),2px 0 0 color-mix\(.+\)$/);
    for (const r of [chip, sent]) {
      expect(r['line-height']).toBeUndefined();
      expect(r['font-size']).toBeUndefined();
    }
    expect(chip.padding).toBeUndefined();
    expect(sent.padding).toBeUndefined();
    expect(chip['padding-inline']).toBeUndefined();
    expect(chip['box-decoration-break']).toBe('clone');
  });

  const bubble = rule('AgentPanel.css', '.ya-you'), composer = rule('AgentMentions.css', '.ya-panel>.ya-comp textarea,.ya-panel>.ya-comp .ibx-ta-mirror');
  for (const [where, line] of [['a sent question', lineOf(bubble)], ['the composer', lineOf(composer, 13.5)]] as const) {
    it(`wraps its words with 4px or more above the tallest letter and the same below the descenders, ${GAP}px or more from a chip on the next line, in ${where}`, () => {
      const [top, bottom] = chip['padding-block']!.split(/\s+/) as [string, string];
      wraps(pill(chip, top, bottom, 13.5), line, 4);
    });
  }

  it('gives the composer the same line in its field and in the text drawn under it, so the caret stays on the words', () => {
    expect(composer['line-height']).toBe(bubble['line-height']);
    expect(rule('Inbox.css', '.ibx-reply textarea,.ibx-ta-mirror')['font-size']).toBe('13.5px');
  });

  it('centers its mark on the pill', () => {
    const [top, bottom] = chip['padding-block']!.split(/\s+/) as [string, string];
    // The mark hangs from the middle of the @'s own box, which runs Inter's .969em above the baseline to .242em below.
    const markMiddle = (0.969 - 0.242) / 2 - (em(mark.margin!.split(/\s+/)[0]!) + em(mark.height!) / 2);
    expect(Math.abs(markMiddle - (CAP + em(top) - em(bottom)) / 2)).toBeLessThanOrEqual(0.01);
  });
});

describe('the other chips inside a line', () => {
  it(`a reply's YJ-n pill: 7px each side, 4px or more above and below its capitals, ${GAP}px or more from a pill on the next line`, () => {
    const yj = rule('AgentPanel.css', '.ya-pill'), size = px(yj.font!.split(/\s+/)[1]!, 0), height = px(yj.height!, 0);
    expect(sides(yj.padding!)).toMatchObject({ l: '7px', r: '7px' });
    expect(yj['line-height']).toBe(yj.height);
    expect(yj['align-items']).toBe('center');
    expect((height - CAP * size) / 2).toBeGreaterThanOrEqual(4);
    const line = Number(rule('AgentPanel.css', '.ya-text')['line-height']) * px(rule('AgentPanel.css', '.ya-msg')['font-size']!, 0);
    expect(line - height).toBeGreaterThanOrEqual(GAP);
  });

  it(`a title's link chip: 7px each side, 3px or more of even room above and below its words, ${GAP}px or more from one on the next line of a card`, () => {
    const lchip = rule('styles.css', '.lchip'), size = 13 * em(lchip['font-size']!);
    const pad = sides(lchip.padding!);
    expect(pad).toMatchObject({ r: '7px', l: '7px' });
    wraps(pill(lchip, pad.t, pad.b, size), lineOf(rule('styles.css', '.card-title:has(.lchip)'), 13), 3);
  });

  it(`a document's task chip: 6px before its status mark, 7px after its title, 4px or more of even room above and below, ${GAP}px or more from the next line`, () => {
    const prose = rule('Documents.css', '.docs-prose'), task = rule('Documents.css', '.docs-prose .task-mention');
    const pad = sides(task.padding!), size = px(prose['font-size']!, 0) * em(task['font-size']!);
    expect(pad).toMatchObject({ r: '7px', l: '6px' });
    wraps(pill(task, pad.t, pad.b, size), lineOf(prose), 4);
    const mark = rule('Documents.css', '.docs-prose .task-mention svg');
    expect(Math.abs((14 / 2 + px(mark['vertical-align']!, size)) - (CAP * size + px(pad.t, size) - px(pad.b, size)) / 2)).toBeLessThanOrEqual(1);
  });
});
