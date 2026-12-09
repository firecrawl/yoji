import { describe, expect, it } from 'vitest';
import { applyEdit, contentFromMarkdown, markdownToBlocks, readableDocument, sectionOf, usesBlockNumbers, type DocumentEdit } from './agentDocuments';
import { PLAN_B_GOALS, PLAN_B_GOALS_BLOCKS, SEASON_PLAN, SEASON_PLAN_BLOCKS } from './agentDocuments.fixture';
import { documentText, EMPTY_DOCUMENT } from './documentContent';

const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const head = (text: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
const doc = (...blocks: object[]) => JSON.stringify({ type: 'doc', content: blocks });
const PLAN = doc(head('Hollow Pine', 1), para('Intro.'), head('Risks'), para('Rain.'), head('Weather', 3), para('Fog at dawn.'), head('Owners'), para('Odette.'));
const text = (e: DocumentEdit, from = PLAN) => documentText(applyEdit(from, e).content);

describe("yoji Agent's document edits", () => {
  it('reads a document as numbered Markdown blocks', () => {
    const r = readableDocument(doc(head('Plan', 1), { type: 'paragraph', content: [{ type: 'text', text: 'Ship ' }, { type: 'text', text: 'it', marks: [{ type: 'bold' }] }, { type: 'text', text: '.' }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [para('one')] }] }, { type: 'paragraph' }));
    expect(r.blocks).toBe(4);
    expect(r.text).toBe('[0] # Plan\n\n[1] Ship **it**.\n\n[2] - one\n\n[3] (empty line)');
  });

  it('finds a section by its heading, through its subsections, up to the next heading at its level', () => {
    const blocks = JSON.parse(PLAN).content;
    expect(sectionOf(blocks, 'risks')).toEqual({ from: 2, to: 5 });
    expect(sectionOf(blocks, '## Weather')).toEqual({ from: 4, to: 5 });
    expect(() => sectionOf(blocks, 'Budget')).toThrow('no heading "Budget". Headings: "Hollow Pine", "Risks", "Weather", "Owners"');
  });

  it('appends, prepends, and inserts at the end of a section or around a block', () => {
    expect(text({ action: 'append', markdown: 'Recap.' })).toMatch(/Odette\. Recap\.$/);
    expect(text({ action: 'prepend', markdown: 'Draft.' })).toMatch(/^Draft\. Hollow Pine/);
    expect(text({ action: 'insertAfter', heading: 'Risks', markdown: '- Wind' })).toContain('Fog at dawn. Wind Owners');
    expect(text({ action: 'insertBefore', heading: 'Owners', markdown: 'Budget: none.' })).toContain('Fog at dawn. Budget: none. Owners');
    expect(text({ action: 'insertAfter', block: 1, markdown: 'More intro.' })).toContain('Intro. More intro. Risks');
    expect(applyEdit(PLAN, { action: 'insertAfter', heading: 'Risks', markdown: '- Wind\n- Ice' }).line).toBe('Added 1 block at the end of “Risks”');
  });

  it('replaces or removes a section, keeping its heading unless the new text brings one', () => {
    expect(text({ action: 'replaceSection', heading: 'Owners', markdown: 'Wren.' })).toMatch(/Owners Wren\.$/);
    expect(text({ action: 'replaceSection', heading: 'Owners', markdown: '## Crew\nWren.' })).toMatch(/Crew Wren\.$/);
    expect(text({ action: 'removeSection', heading: 'Risks' })).toBe('Hollow Pine Intro. Owners Odette.');
  });

  it('replaces or removes blocks by number, and says what a bad call should name', () => {
    expect(text({ action: 'replaceBlocks', block: 3, markdown: 'Snow.' })).toContain('Risks Snow. Weather');
    expect(text({ action: 'removeBlocks', block: 4, through: 5 })).toContain('Rain. Owners');
    expect(() => applyEdit(PLAN, { action: 'replaceBlocks', block: 9, markdown: 'x' })).toThrow('block as a block number from 0 to 7');
    expect(() => applyEdit(PLAN, { action: 'append' })).toThrow('markdown is required');
    expect(() => applyEdit(PLAN, { action: 'rewrite' as never })).toThrow('action is one of');
  });

  it('fills an empty document instead of leaving its blank line first', () => {
    expect(JSON.parse(applyEdit(EMPTY_DOCUMENT, { action: 'append', markdown: 'First.' }).content).content).toEqual([para('First.')]);
    expect(JSON.parse(applyEdit(doc(para('Goal.'), { type: 'paragraph' }), { action: 'append', markdown: '## Risks' }).content).content).toEqual([para('Goal.'), head('Risks'), { type: 'paragraph' }]);
    expect(contentFromMarkdown('')).toBe(EMPTY_DOCUMENT);
    expect(JSON.parse(contentFromMarkdown('# Shot list\n- Ridge')).content.map((b: { type: string }) => b.type)).toEqual(['heading', 'bulletList']);
  });

  it('knows which edits name blocks by number', () => {
    expect(usesBlockNumbers({ action: 'append', markdown: 'x' })).toBe(false);
    expect(usesBlockNumbers({ action: 'insertAfter', heading: 'Risks', markdown: 'x' })).toBe(false);
    expect(usesBlockNumbers({ action: 'replaceBlocks', block: 2, markdown: 'x' })).toBe(true);
  });
});

describe('restructuring a section in a long working document', () => {
  const blocksOf = (content: string) => JSON.parse(content).content;
  const goals = (): string => applyEdit(SEASON_PLAN, { action: 'replaceSection', heading: 'Plan B / Goals', markdown: PLAN_B_GOALS }).content;

  it('names a heading that repeats by its path, and says which paths there are when the name alone is ambiguous', () => {
    expect(() => sectionOf(SEASON_PLAN_BLOCKS, 'Goals')).toThrow('"Goals" matches 2 headings: "Season plan / Goals" (block 6), "Season plan / Plan B / Goals" (block 11). Name one by its path as shown, or use its block numbers');
    expect(sectionOf(SEASON_PLAN_BLOCKS, 'Plan B / Goals')).toEqual({ from: 11, to: 16 });
    expect(sectionOf(SEASON_PLAN_BLOCKS, 'Season plan / Plan B / Goals')).toEqual({ from: 11, to: 16 });
    expect(sectionOf(SEASON_PLAN_BLOCKS, '### plan b > goals')).toEqual({ from: 11, to: 16 });
    expect(sectionOf(SEASON_PLAN_BLOCKS, 'Plan B')).toEqual({ from: 9, to: 21 });
    expect(() => sectionOf(SEASON_PLAN_BLOCKS, 'Plan B / Budget')).toThrow('no heading "Plan B / Budget"');
  });

  it('rewrites the Goals under Plan B with each goal\u2019s points nested under it and the guardrail as its own callout', () => {
    const done = applyEdit(SEASON_PLAN, { action: 'replaceSection', heading: 'Plan B / Goals', markdown: PLAN_B_GOALS });
    expect(done.line).toBe('Rewrote the section \u201cGoals\u201d');
    expect(blocksOf(done.content)).toEqual([...SEASON_PLAN_BLOCKS.slice(0, 11), ...PLAN_B_GOALS_BLOCKS, ...SEASON_PLAN_BLOCKS.slice(17)]);
  });

  it('makes the same change by block numbers, which is what the agent falls back to', () => {
    expect(applyEdit(SEASON_PLAN, { action: 'replaceBlocks', block: 11, through: 16, markdown: PLAN_B_GOALS }).content).toBe(goals());
  });

  it('reads nested lists and callouts back as Markdown that makes the same blocks', () => {
    const edited = goals(), blocks = blocksOf(edited);
    const shown = readableDocument(edited).text.split(/\n\n(?=\[\d+\] )/).map((b) => b.replace(/^\[\d+\] /, ''));
    expect(shown).toHaveLength(blocks.length);
    for (const i of [12, 13, 17]) expect(markdownToBlocks(shown[i]!)).toEqual([blocks[i]]);
    expect(shown[12]).toBe('1. **Goal 1:** ship more trail films.\n  - Today: 1 a day, so 5 a week.\n  - Target: 10 a week through the cutting room.\n2. **Goal 2:** make trail films self-serve and fast, with templates built on the field guide.\n  - First, get 3 templates live.\n  - Then measure the share of trail films made from templates, starting with a baseline.');
  });
});
