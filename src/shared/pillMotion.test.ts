// The Jump to latest pill's motion (shared/pillMotion): native springs that keep their speed, so the pill turns around
// mid-way from where it is without a jump, and always ends shown or hidden after the last flip, however fast you scroll
// back and forth across the threshold. Under Reduce Motion it only fades.
import { describe, expect, it } from 'vitest';
import { PILL_HIDDEN, PILL_SPRING, PRESS_SPRING, pillAtRest, pillPose, pillStep, pillTiming, pillToward, springPhysics, type PillMotion, type PillSpring } from './pillMotion';

const run = (m: PillMotion, ms: number, spring: PillSpring | null) => {
  for (let i = 0; i < ms / 16; i++) m = pillStep(m, 16, spring);
  return m;
};

describe('the Jump to latest pill', () => {
  it('turns a response and damping fraction into the spring iOS runs', () => {
    const { mass, stiffness, damping } = springPhysics({ response: 0.5, damping: 1 });
    expect(mass).toBe(1);
    expect(stiffness).toBeCloseTo((2 * Math.PI / 0.5) ** 2);
    expect(damping).toBeCloseTo(2 * Math.sqrt(stiffness));
  });

  it('runs on a native spring: response 0.35 to 0.45 s, damping 0.8 to 0.9', () => {
    const s = PILL_SPRING;
    expect(s.response).toBeGreaterThanOrEqual(0.35);
    expect(s.response).toBeLessThanOrEqual(0.45);
    expect(s.damping).toBeGreaterThanOrEqual(0.8);
    expect(s.damping).toBeLessThanOrEqual(0.9);
    const t = pillTiming(s);
    expect(t.enter).toBeLessThan(350);
    expect(t.settled).toBeLessThan(500);
  });

  it('presses on a quicker spring than it comes in on', () => {
    expect(pillTiming(PRESS_SPRING).enter).toBeLessThan(pillTiming(PILL_SPRING).enter);
  });

  it('rises by position and scale, and is fully opaque well before it lands', () => {
    expect(pillPose(0, false)).toEqual({ y: 14, scale: 0.86, opacity: 0 });
    expect(pillPose(0.5, false).opacity).toBe(1);
    expect(pillPose(1, false)).toEqual({ y: 0, scale: 1, opacity: 1 });
  });

  it('only fades under Reduce Motion, in DUR.fast', () => {
    expect(pillTiming(null).settled).toBe(150);
    for (const x of [0, 0.3, 1]) expect(pillPose(x, true)).toEqual({ y: 0, scale: 1, opacity: x });
  });

  it('turns around from where it is, keeping its speed, when it flips mid-way', () => {
    const going = run(pillToward(PILL_HIDDEN, true), 80, PILL_SPRING);
    expect(going.x).toBeGreaterThan(0.2);
    expect(going.x).toBeLessThan(0.97);
    const flipped = pillToward(going, false);
    expect([flipped.x, flipped.v]).toEqual([going.x, going.v]);
    const next = pillStep(flipped, 16, PILL_SPRING);
    expect(next.x).toBeGreaterThan(going.x - 0.1);
    expect(next.x - going.x).toBeLessThan(going.v * 0.016 + 0.01);
    const half = run(pillToward(PILL_HIDDEN, true), 48, null), back = pillStep(pillToward(half, false), 16, null);
    expect(back.x).toBeLessThan(half.x);
    expect(back.x).toBeGreaterThan(0);
  });

  it('never jumps more than a frame of travel, and always ends where the last flip sent it', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let trial = 0; trial < 300; trial++) {
      const spring = trial % 4 === 3 ? null : PILL_SPRING;
      let m = PILL_HIDDEN, shown = false;
      for (let i = 0; i < 40; i++) {
        if (rand() < 0.35) m = pillToward(m, (shown = !shown));
        const next = pillStep(m, 4 + rand() * 30, spring);
        expect(Math.abs(next.x - m.x)).toBeLessThan(0.4);
        m = next;
      }
      m = run(m, 800, spring);
      expect(pillAtRest(m)).toBe(true);
      expect(m.x).toBe(shown ? 1 : 0);
    }
  });
});
