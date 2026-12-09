import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HANDLE_OFFSET } from './documentEditor';

const css = readFileSync(resolve(import.meta.dirname, 'Documents.css'), 'utf8');
const sidePadding = (rule: string) => {
  const parts = /padding:([^;}]+)/.exec(rule)![1].trim().split(/\s+/).map(parseFloat);
  return parts.length === 4 ? Math.min(parts[1], parts[3]) : parts[1] ?? parts[0];
};

describe('block handle', () => {
  it('stays inside the page at every width', () => {
    const wide = /\n\.docs-page\{[^}]*\}/.exec(css)![0];
    const narrow = /@media\(max-width:900px\)\{[^\n]*?(\.docs-page\{[^}]*\})/.exec(css)![1];
    expect(sidePadding(wide)).toBeGreaterThanOrEqual(HANDLE_OFFSET + 4);
    expect(sidePadding(narrow)).toBeGreaterThanOrEqual(HANDLE_OFFSET + 4);
  });
});
