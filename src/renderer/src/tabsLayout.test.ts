// The tab strip on a wide window: tabs keep a light, browser-like size and sit at the start, the + follows the last tab,
// and the free space after them stays empty. Tabs narrow together only when they no longer fit.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(import.meta.dirname, path), 'utf8');
const css = read('Tabs.css'), tsx = read('Tabs.tsx');
const rule = (selector: string): string => {
  const at = css.indexOf(`\n${selector}{`);
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at + selector.length + 2, css.indexOf('}', at));
};
const flex = (body: string) => body.match(/(?:^|;)flex:([^;]+)/)?.[1];

describe('tab strip width', () => {
  it('gives each tab a set width that never grows into the free space', () => {
    const tab = rule('.tabs-tab');
    const width = Number(tab.match(/(?:^|;)width:(\d+)px/)?.[1]);
    expect(width).toBeGreaterThanOrEqual(160);
    expect(width).toBeLessThanOrEqual(200);
    expect(tab).not.toMatch(/max-width|flex-grow:[1-9]/);
    expect(flex(tab)).toBe('0 1 auto');
    expect(Number(tab.match(/min-width:(\d+)px/)?.[1])).toBeLessThan(width);
  });

  it('keeps the tab, its title and its icon compact inside the 42 px bar', () => {
    const height = Number(rule('.tabs-tab').match(/(?:^|;)height:(\d+)px/)?.[1]);
    expect(height).toBeLessThanOrEqual(26);
    expect(Number(rule('.tabs-add').match(/(?:^|;)height:(\d+)px/)?.[1])).toBe(height);
    expect(Number(rule('.tabs-select').match(/font-size:([\d.]+)px/)?.[1])).toBeLessThanOrEqual(12);
    expect(Number(rule('.tabs-glyph').match(/(?:^|;)width:(\d+)px/)?.[1])).toBeLessThanOrEqual(14);
    expect(rule('.tabs-glyph .ag-av')).toContain('width:14px;height:14px');
  });

  it('keeps the tab list to its tabs, with the + right after it and the empty space at the end', () => {
    expect(flex(rule('.tabs-scroll'))).toBe('0 1 auto');
    expect(flex(rule('.tabs-add'))).toBe('none');
    expect(flex(rule('.tabs-drag'))).toBe('1');
    const strip = tsx.slice(tsx.indexOf('<div className={`tabs-scroll'));
    expect(strip.indexOf('className="tabs-add"')).toBeGreaterThan(strip.indexOf('{state.tabs.map('));
    expect(strip.indexOf('className="tabs-add"')).toBeLessThan(strip.indexOf('<div className="tabs-drag" />'));
  });
});
