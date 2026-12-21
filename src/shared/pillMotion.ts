// The Jump to latest pill's enter, exit and press, the same on the Mac and the phone. The pill's place between hidden
// (0) and shown (1) runs on a spring in the terms iOS uses (a response in seconds and a damping fraction), so it moves with
// mass: it carries its speed, and a pill that flips back mid-way turns around from where it is and how fast it's going.
// The phone runs this spring in Reanimated; the Mac steps the same physics every frame. The pill lifts into place and
// grows, anchored on its bottom edge, and fades only at the very start. Under Reduce Motion it only fades, on a straight
// DUR.fast line that also turns around where it is.
import { DUR } from './motion';

/** A spring as iOS names it: how long one swing takes (s), and how much of the bounce is damped (1 has none). */
export type PillSpring = { response: number; damping: number };

/** The pill comes in and goes out on a snappy spring with almost no bounce. */
export const PILL_SPRING: PillSpring = { response: 0.4, damping: 0.86 };
/** Pressing the pill shrinks it to PRESS_SCALE on a quick, almost unbouncy spring, and lets go on the same one. */
export const PRESS_SPRING: PillSpring = { response: 0.22, damping: 0.86 };
export const PRESS_SCALE = 0.96;

/** A spring's mass, stiffness and damping, for physics that run with them (Reanimated's withSpring, pillStep). */
export function springPhysics(s: PillSpring): { mass: number; stiffness: number; damping: number } {
  'worklet';
  const w = (2 * Math.PI) / s.response;
  return { mass: 1, stiffness: w * w, damping: 2 * s.damping * w };
}

/** Where the pill is: x from 0 (hidden) to 1 (shown), its speed in x per second, and where it's headed. */
export type PillMotion = { x: number; v: number; to: 0 | 1 };
export const PILL_HIDDEN: PillMotion = { x: 0, v: 0, to: 0 };
/** Within this of where it's headed and this slow, the pill is at rest: under half a point. */
const NEAR = 0.003, SLOW = 0.05;

/** Heads the pill in or out from wherever it is now, keeping its speed. */
export const pillToward = (m: PillMotion, shown: boolean): PillMotion => ({ ...m, to: shown ? 1 : 0 });
export const pillAtRest = (m: PillMotion): boolean => m.x === m.to && m.v === 0;

/** The pill ms later on `spring`, or on the Reduce Motion fade when it's null. Long gaps (a hidden window) are cut to 100 ms. */
export function pillStep(m: PillMotion, ms: number, spring: PillSpring | null): PillMotion {
  if (pillAtRest(m)) return m;
  const t = Math.min(Math.max(ms, 0), 100);
  if (!spring) {
    const left = m.to - m.x, go = t / DUR.fast;
    return Math.abs(left) <= go ? { x: m.to, v: 0, to: m.to } : { x: m.x + Math.sign(left) * go, v: 0, to: m.to };
  }
  const { mass, stiffness, damping } = springPhysics(spring);
  let { x, v } = m;
  for (let i = 0; i < Math.ceil(t); i++) {
    const dt = Math.min(1, t - i) / 1000;
    v += ((-stiffness * (x - m.to) - damping * v) / mass) * dt;
    x += v * dt;
  }
  return Math.abs(x - m.to) < NEAR && Math.abs(v) < SLOW ? { x: m.to, v: 0, to: m.to } : { x, v, to: m.to };
}

/** How the pill sits at x: lifted y pt (down is positive) and scaled around its bottom edge, at an opacity. */
export type PillPose = { y: number; scale: number; opacity: number };

/** The pose at x: 14 pt low at 0.86 when hidden, fully opaque by 0.4 of the way; still is Reduce Motion, which only fades. */
export function pillPose(x: number, still: boolean): PillPose {
  'worklet';
  if (still) return { y: 0, scale: 1, opacity: Math.min(1, Math.max(0, x)) };
  return { y: (1 - x) * 14, scale: 0.86 + 0.14 * x, opacity: Math.min(1, Math.max(0, x / 0.4)) };
}

/** How long the pill takes to come in and to go out from rest (ms), to within a point of its place: what it looks like. */
export function pillTiming(spring: PillSpring | null): { enter: number; exit: number; settled: number } {
  const run = (shown: boolean, near: number) => {
    let m: PillMotion = pillToward({ x: shown ? 0 : 1, v: 0, to: shown ? 0 : 1 }, shown), t = 0;
    while (Math.abs(m.x - m.to) > near || (near === 0 && !pillAtRest(m))) {
      m = pillStep(m, 1, spring);
      t++;
      if (t > 3000) break;
    }
    return t;
  };
  return { enter: run(true, 0.02), exit: run(false, 0.02), settled: run(true, 0) };
}
