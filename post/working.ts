// The one frame every Yoji Post screen catches a working agent in. The real apps loop two effects while an agent
// works: the petal loader (v04 bloom-build, a 2.4s loop: PetalLoader.css on Mac, PetalLoader.tsx on the phone, both
// from src/shared/petalLoader.ts; with THINKING_LOADER = 'matrix', the grid: each cell glows in the accent on its
// own phase, `ag-matrix` in src/renderer/src/Agents.css and GridIcon in mobile/src/components/agents/Agent.tsx) and
// the status shimmer (a bright band sweeping the text every 2.2s, `ag-shimmer` on Mac and Shimmer on the phone). A still
// can't loop, so both are held at these points: the bloom mid-build (three petals out, the fourth growing) or one
// grid cell at full glow, one on its way up and one fading, with the band about two-fifths of the way along the line. working.test.ts keeps the copies below in step with the Mac, and the phone app's own parity tests with the phone app.

export const MATRIX_LOOP_MS = 2400;
export const SHIMMER_LOOP_MS = 2200;
/** How far into the matrix's loop the still is taken. */
export const MATRIX_AT_MS = 1110;
/** How far into the petal loader's loop the still is taken. */
export const PETAL_AT_MS = 720;
/** How far into the shimmer's sweep the still is taken. */
export const SHIMMER_AT_MS = 950;

/** Each grid cell's phase in the loop (MATRIX in Agent.tsx and agentsUi.tsx). */
export const MATRIX = [0, 0.5, 0.25, 0.75, 0.1, 0.6, 0.35, 0.85, 0.2];

/** One cell's glow at loop position t, as glowAt in Agent.tsx: up over 14%, held to 22%, down by 46%, then dark. */
export function glowAt(t: number): number {
  const ease = (x: number) => x * x * (3 - 2 * x);
  if (t < 0.14) return ease(t / 0.14);
  if (t < 0.22) return 1;
  if (t < 0.46) return ease(1 - (t - 0.22) / 0.24);
  return 0;
}

/** Half the phone shimmer band's width, in ems of its text (BAND_EM in Agent.tsx). */
export const SHIMMER_BAND_EM = 1.6;

/**
 * Where the phone shimmer's band is centred at the still, as a CSS length along the line: Shimmer in Agent.tsx sweeps
 * it from a band's width before the line's start to a band's width past its end.
 */
export function shimmerCentre(): string {
  const p = SHIMMER_AT_MS / SHIMMER_LOOP_MS;
  return `calc(${+(p * 100).toFixed(3)}% + ${+((2 * p - 1) * SHIMMER_BAND_EM).toFixed(3)}em)`;
}

const HELD: Record<string, number> = {
  'ag-matrix': MATRIX_AT_MS,
  'ag-shimmer': SHIMMER_AT_MS,
  ...Object.fromEntries([0, 1, 2, 3, 4].flatMap((i) => [['pl-a' + i, PETAL_AT_MS], ['pl-s' + i, PETAL_AT_MS]])),
};

/**
 * Mac: holds the renderer's own CSS animations at those points. The petals share one clock; each matrix cell keeps the negative delay the app
 * gives it, so setting every cell's clock to the same time puts each one at its own phase, as on screen. Rows that
 * mount later (data arriving, a tab opening) are held too.
 */
export function holdWorkingFrame(): void {
  const hold = () => {
    for (const a of document.getAnimations()) {
      if (!(a instanceof CSSAnimation) || !(a.animationName in HELD)) continue;
      if (a.playState !== 'paused') a.pause();
      a.currentTime = HELD[a.animationName]!;
    }
  };
  hold();
  new MutationObserver(hold).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
}
