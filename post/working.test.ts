// Yoji Post draws the working state from copies of the apps' animation constants; this fails if the Mac changes its
// matrix or shimmer so the held frame would stop matching what's on screen (the phone app's own parity tests cover the phone).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PETAL_LOOP } from '../src/shared/petalLoader';
import { MATRIX, MATRIX_LOOP_MS, PETAL_AT_MS, SHIMMER_LOOP_MS } from './working';

const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8');
const macCss = read('src/renderer/src/Agents.css');
const macGrid = read('src/renderer/src/agentsUi.tsx');
const petalCss = read('src/renderer/src/PetalLoader.css');
const matrixIn = (src: string) => JSON.parse(src.match(/const MATRIX = (\[[^\]]+\]);/)![1]!) as number[];

describe('Yoji Post working frame', () => {
  it('uses the Mac’s cell phases', () => {
    expect(matrixIn(macGrid)).toEqual(MATRIX);
  });

  it('uses the Mac’s loop lengths', () => {
    expect(macCss).toContain(`animation:ag-matrix ${MATRIX_LOOP_MS / 1000}s`);
    expect(macCss).toContain(`animation:ag-shimmer ${SHIMMER_LOOP_MS / 1000}s`);
    for (let i = 0; i < 5; i++) expect(petalCss).toContain(`animation:pl-a${i} ${PETAL_LOOP}s linear infinite,pl-s${i} ${PETAL_LOOP}s linear infinite`);
    expect(PETAL_AT_MS).toBeLessThan(PETAL_LOOP * 1000);
  });
});
