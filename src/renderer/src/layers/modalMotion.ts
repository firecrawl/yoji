// How the New task modal comes and goes: centred on the window, it grows a little from its own centre and fades in, its
// scrim darkening with it, and on the way out it fades and shrinks back evenly. Its centring is its margins, not a
// transform, so the scale pivots on the middle of the box and both sides move together. Both start from wherever the
// modal is now, so Esc while it opens turns it around mid-way and a reopen while it closes grows it back without
// starting over. Reduced motion fades only.
import { DUR, EASE, easeCss } from '../../../shared/motion';
import { reduced } from '../motion';

/** The scale a fresh modal grows from. */
export const MODAL_FROM = 0.96;
/** The scale a closing modal shrinks to. */
export const MODAL_TO = 0.96;
const FRAME = 1000 / 60;
/** The growth settles over 300 ms on the enter curve; on the way out the box goes in 80 ms and the shade lifts in 100 ms. */
const GROW = DUR.base * 1.5, OUT = DUR.instant * 0.8, SHADE_OUT = DUR.instant;

/** A modal's opacity and scale as drawn this frame, part way through any animation. */
function drawn(el: HTMLElement): { opacity: number; scale: number } {
  const cs = getComputedStyle(el), scale = parseFloat(cs.scale);
  return { opacity: Number(cs.opacity), scale: Number.isFinite(scale) ? scale : 1 };
}

const stop = (el: HTMLElement | null): void => el?.getAnimations().forEach((a) => a.cancel());

/**
 * Brings the modal and its scrim in: from nothing on a fresh open, or from where a close left them when it reopens part
 * way out. Either way it starts one frame along, so the first frame drawn already moves.
 */
export function modalIn(box: HTMLElement, scrim: HTMLElement | null, fresh: boolean): void {
  const from = fresh ? { opacity: 0, scale: MODAL_FROM } : drawn(box), shade = fresh || !scrim ? 0 : drawn(scrim).opacity;
  stop(box);
  stop(scrim);
  const easing = easeCss(EASE.enter);
  const runs = [box.animate([{ opacity: from.opacity }, { opacity: 1 }], { duration: DUR.instant, easing })];
  if (!reduced() && from.scale !== 1) runs.push(box.animate([{ scale: String(from.scale) }, { scale: '1' }], { duration: GROW, easing }));
  if (scrim) runs.push(scrim.animate([{ opacity: shade }, { opacity: 1 }], { duration: DUR.base, easing }));
  for (const run of runs) run.currentTime = FRAME;
}

/** Takes the modal and its scrim out from where they are now, one frame along; resolves when they're gone, rejects if a reopen interrupts. */
export function modalOut(box: HTMLElement, scrim: HTMLElement | null): Promise<void> {
  const from = drawn(box), shade = scrim ? drawn(scrim).opacity : 0;
  stop(box);
  stop(scrim);
  const duration = Math.max(OUT * from.opacity, FRAME * 2), fill = 'forwards' as const;
  const runs = [box.animate([{ opacity: from.opacity }, { opacity: 0 }], { duration, easing: 'linear', fill })];
  if (!reduced()) runs.push(box.animate([{ scale: String(from.scale) }, { scale: String(MODAL_TO) }], { duration, easing: 'linear', fill }));
  if (scrim) runs.push(scrim.animate([{ opacity: shade }, { opacity: 0 }], { duration: Math.max(SHADE_OUT * shade, FRAME * 2), easing: 'linear', fill }));
  for (const run of runs) run.currentTime = FRAME;
  return Promise.all(runs.map((run) => run.finished)).then(() => undefined);
}
