// The Jump to latest pill a chat scrolled up shows, with how many arrived meanwhile: a glass capsule over the chat. It
// rises in and sinks out on shared/pillMotion's spring, stepped every frame and painted without a React render, moving
// by position and scale; it carries its speed, so shown again on the way out it turns around from where it is, in the
// same element. Going out it stays on screen, inert, until it has gone. Pressing shrinks it to PRESS_SCALE with a
// highlight on the press spring; a click jumps at once and the pill leaves from its pressed size.
import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type SVGProps } from 'react';
import { jumpLabel } from '../../shared/chatScroll';
import { DUR } from '../../shared/motion';
import { PILL_HIDDEN, PILL_SPRING, PRESS_SCALE, PRESS_SPRING, pillAtRest, pillPose, pillStep, pillToward, type PillMotion, type PillSpring } from '../../shared/pillMotion';

const still = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** A spring from rest as CSS linear(), sampled every 10 ms for ms, for the press, which CSS runs. */
function springCss(spring: PillSpring, ms: number): string {
  let m: PillMotion = pillToward(PILL_HIDDEN, true);
  const at = [0];
  for (let t = 10; t < ms; t += 10) (m = pillStep(m, 10, spring)), at.push(+m.x.toFixed(4));
  return `linear(${[...at, 1].join(', ')})`;
}
const PRESS: CSSProperties = { ['--jump-press' as string]: PRESS_SCALE, ['--jump-spring' as string]: springCss(PRESS_SPRING, DUR.slow) };

function paint(el: HTMLButtonElement, x: number): void {
  const p = pillPose(x, still());
  el.style.opacity = p.opacity >= 1 ? '' : p.opacity.toFixed(3);
  const moved = Math.abs(p.y) > 0.01 || Math.abs(p.scale - 1) > 0.0005;
  el.style.transform = moved ? `translateY(${p.y.toFixed(2)}px) scale(${p.scale.toFixed(4)})` : '';
}

/**
 * The glass's lens: a displacement map as wide and tall as the pill that leaves its middle alone and bends what's
 * behind its rim inward, the way a glass capsule's edge does, ahead of the frost in the shell's backdrop filter.
 */
function lensMap(w: number, h: number): string {
  const edge = Math.min(0.2, h / 2 / w);
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><defs><linearGradient id='x'><stop offset='0' stop-color='#f00'/><stop offset='${edge}' stop-color='#800000'/><stop offset='${1 - edge}' stop-color='#800000'/><stop offset='1' stop-color='#000'/></linearGradient><linearGradient id='y' x2='0' y2='1'><stop offset='0' stop-color='#0f0'/><stop offset='.32' stop-color='#008000'/><stop offset='.68' stop-color='#008000'/><stop offset='1' stop-color='#000'/></linearGradient></defs><rect width='100%' height='100%' fill='url(#x)'/><rect width='100%' height='100%' fill='url(#y)' style='mix-blend-mode:screen'/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const arrow = <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 2v6M2.5 5.5 5 8l2.5-2.5" /></svg>;

/** `held` is the count while you're scrolled up (0 for none new) and null while you follow the newest message. */
export function JumpToLatest({ held, onJump, wrap = 'cap-jump-wrap', className = 'cap-jump', icon = arrow }: { held: number | null; onJump: () => void; wrap?: string; className?: string; icon?: ReactElement<SVGProps<SVGSVGElement>> }): ReactNode {
  const shown = held !== null;
  const [leaving, setLeaving] = useState(false);
  const [was, setWas] = useState(shown);
  if (was !== shown) {
    setWas(shown);
    if (!shown) setLeaving(true);
  }
  const [count, setCount] = useState(held ?? 0);
  if (held !== null && held !== count) setCount(held);
  const ref = useRef<HTMLButtonElement>(null), lens = useRef<SVGFEImageElement>(null);
  const lensId = `jump-lens${useId().replace(/:/g, '')}`;
  const motion = useRef<PillMotion>(PILL_HIDDEN), frame = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    motion.current = pillToward(motion.current, shown);
    const land = () => {
      frame.current = 0;
      if (motion.current.to === 0) setLeaving(false);
    };
    if (typeof requestAnimationFrame !== 'function') {
      motion.current = { x: motion.current.to, v: 0, to: motion.current.to };
      paint(el, motion.current.x);
      return land();
    }
    paint(el, motion.current.x);
    if (frame.current) return;
    let last = performance.now();
    const tick = (now: number) => {
      motion.current = pillStep(motion.current, now - last, still() ? null : PILL_SPRING);
      last = now;
      if (ref.current) paint(ref.current, motion.current.x);
      if (pillAtRest(motion.current)) return land();
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [shown]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('.jump-shell'), map = lens.current;
    if (!el || !map) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    map.setAttribute('width', String(w));
    map.setAttribute('height', String(h));
    map.setAttribute('href', lensMap(w, h));
    el.style.backdropFilter = `url(#${lensId}) blur(6px) saturate(1.8) brightness(1.06)`;
  }, [count, shown, leaving, lensId]);
  if (!shown && !leaving) return null;
  return (
    <div className={wrap}>
      <button ref={ref} type="button" className={className} style={PRESS} onClick={onJump} inert={!shown} aria-hidden={!shown || undefined}>
        <span className="jump-press">
          <span className="jump-shell" aria-hidden="true">
            <svg width="0" height="0" className="jump-lens" aria-hidden="true">
              <filter id={lensId} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
                <feImage ref={lens} x="0" y="0" preserveAspectRatio="none" result="map" />
                <feDisplacementMap in="SourceGraphic" in2="map" scale="12" xChannelSelector="R" yChannelSelector="G" />
              </filter>
            </svg>
          </span>
          <span className="jump-label">{jumpLabel(count)}</span>
          {cloneElement(icon, { className: 'jump-icon' })}
        </span>
      </button>
    </div>
  );
}
