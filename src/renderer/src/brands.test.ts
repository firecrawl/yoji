import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRANDS, brandLogo } from './brands';
import { MODEL_MARKS } from './ProviderMark';

const DIR = join(__dirname, '../../shared/brands');
const files = readdirSync(DIR).filter((f) => /\.(svg|png)$/.test(f));
const vectors = files.filter((f) => f.endsWith('.svg'));

describe('src/shared/brands', () => {
  it('has a file for every brand, and no file nothing draws', () => {
    expect(files.map((f) => f.slice(0, -4)).sort()).toEqual([...BRANDS].sort());
    expect(files.filter((f) => f.endsWith('.png')), 'Google publishes the Gemini sparkle only as an image').toEqual(['gemini.png']);
    for (const b of BRANDS) expect(brandLogo(b), b).toBeTruthy();
    for (const m of Object.values(MODEL_MARKS)) for (const b of Object.values(m)) if (typeof b === 'string') expect(BRANDS, b).toContain(b);
  });

  it('keeps every mark a self-contained vector: a viewBox, no text, script or outside reference', () => {
    for (const f of vectors) {
      const svg = readFileSync(join(DIR, f), 'utf8');
      expect(svg, f).toMatch(/<svg[^>]*viewBox="/);
      expect(svg, f).not.toMatch(/<(text|script|image|foreignObject)\b|xlink:href|href="http|@import/);
    }
  });
});
