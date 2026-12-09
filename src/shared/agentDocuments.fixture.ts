// A plan shaped like a long working document after a few rounds of edits: a "Goals" heading near the top and another
// inside a newer section, goals whose sub-bullets were pasted as separate lists beside them, a quote used as a
// callout, and deeply nested lists further down. Every name and number in it is made up.
import type { DocNode } from './documentMarkdown';

const text = (t: string, bold = false): DocNode => (bold ? { type: 'text', text: t, marks: [{ type: 'bold' }] } : { type: 'text', text: t });
const para = (...kids: (string | DocNode)[]): DocNode => (kids.length ? { type: 'paragraph', content: kids.map((k) => (typeof k === 'string' ? text(k) : k)) } : { type: 'paragraph' });
const head = (t: string, level: number): DocNode => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const item = (...kids: (string | DocNode)[]): DocNode => ({ type: 'listItem', content: kids.map((k) => (typeof k === 'string' ? para(k) : k)) });
const bullets = (...items: DocNode[]): DocNode => ({ type: 'bulletList', content: items });
const numbered = (start: number, ...items: DocNode[]): DocNode => ({ type: 'orderedList', attrs: { start }, content: items });
const studio = (name: string, why: string, copy: string) => item(name, bullets(item('Why they win:', bullets(item(why))), item('Copy:', bullets(item(copy)))));

export const SEASON_PLAN_BLOCKS: DocNode[] = [
  head('Season plan', 1),
  para('Notes for the Hollow Pine trail film season.'),
  head('Context', 2),
  para('One trail film a day from the cutting room, reviewed by Odette.'),
  head('Core numbers', 3),
  para('Median saves per 1K followers: 3.2.'),
  head('Goals', 2),
  bullets(item('Five films a week.'), item('Keep the field guide current.')),
  { type: 'horizontalRule' },
  head('Plan B', 2),
  para(),
  head('Goals', 3),
  numbered(1, item(para(text('Goal 1: Ship more trail films, without losing quality.', true)))),
  bullets(item('Today: 1 trail film a day, so 5 a week.'), item('Target: 10 trail films a month.')),
  numbered(2, item(para(text('Goal 2: Make design self-serve.', true)))),
  bullets(item('First step: templates built on the field guide.'), item('Measure: share of films from templates.')),
  { type: 'blockquote', content: [para(text('Guardrail, not a goal:', true), ' median saves per 1K followers stays at or above 3.2.')] },
  head('Why these goals', 3),
  bullets(item('Output counts measure activity, not quality.'), item('So Goal 1 is paired with a quality guardrail.')),
  head('Reference studios', 3),
  bullets(studio('Juniper Reels', 'Pacing and sound on every cut.', 'The pacing standard for trail films.'), studio('Bramble House', 'A steady look across every still.', 'Still frames that hold together.')),
  para(),
];

export const SEASON_PLAN = JSON.stringify({ type: 'doc', content: SEASON_PLAN_BLOCKS });

/** The Goals in "Plan B" as they should read: each goal's points nested under it, and the guardrail as its own callout. */
export const PLAN_B_GOALS = [
  '### Goals',
  '',
  '1. **Goal 1:** ship more trail films.',
  '   - Today: 1 a day, so 5 a week.',
  '   - Target: 10 a week through the cutting room.',
  '2. **Goal 2:** make trail films self-serve and fast, with templates built on the field guide.',
  '   - First, get 3 templates live.',
  '   - Then measure the share of trail films made from templates, starting with a baseline.',
  '',
  '> **Guardrail, not a goal:** median saves per 1K followers stays at or above 3.2.',
].join('\n');

export const PLAN_B_GOALS_BLOCKS: DocNode[] = [
  head('Goals', 3),
  { type: 'orderedList', content: [
    item(para(text('Goal 1:', true), ' ship more trail films.'), bullets(item('Today: 1 a day, so 5 a week.'), item('Target: 10 a week through the cutting room.'))),
    item(para(text('Goal 2:', true), ' make trail films self-serve and fast, with templates built on the field guide.'), bullets(item('First, get 3 templates live.'), item('Then measure the share of trail films made from templates, starting with a baseline.'))),
  ] },
  { type: 'blockquote', content: [para(text('Guardrail, not a goal:', true), ' median saves per 1K followers stays at or above 3.2.')] },
];
