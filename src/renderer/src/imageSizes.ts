// The size of every picture a description or document has shown on this Mac, kept in localStorage, so its <img> gets its
// width and height on the first frame and the text under it starts where it ends up. A picture added from now on
// carries its size in the document (insertImages); this covers the ones added before that, and pictures not seen yet
// that a task's warm-up (taskWarmup.ts) fetches before the task opens.
const KEY = 'yoji.imageSizes';
const MAX = 600;

let sizes: Map<string, [number, number]> | null = null;

function all(): Map<string, [number, number]> {
  if (sizes) return sizes;
  sizes = new Map();
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '[]') as unknown;
    if (Array.isArray(saved)) for (const e of saved) if (Array.isArray(e) && typeof e[0] === 'string' && e[1] > 0 && e[2] > 0) sizes.set(e[0], [e[1], e[2]]);
  } catch {
    /* starts empty */
  }
  return sizes;
}

/** The natural width and height of the picture at `src`, when this Mac has seen it. */
export const imageSize = (src: string): [number, number] | undefined => all().get(src);

export function rememberImageSize(src: string, width: number, height: number): void {
  if (!src || !(width > 0) || !(height > 0)) return;
  const m = all(), had = m.get(src);
  if (had && had[0] === width && had[1] === height) return;
  m.delete(src);
  m.set(src, [width, height]);
  while (m.size > MAX) m.delete(m.keys().next().value!);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify([...m].map(([s, [w, h]]) => [s, w, h])));
  } catch {
    /* kept for this session */
  }
}

/** Loads the picture at `src` once, only to learn its size. */
export function learnImageSize(src: string): void {
  if (imageSize(src) || typeof Image === 'undefined') return;
  const img = new Image();
  img.onload = () => rememberImageSize(src, img.naturalWidth, img.naturalHeight);
  img.src = src;
}

/** Remembers the size of each picture a description or document loads. Returns the stop function. */
export function watchImageSizes(root: Document = document): () => void {
  const loaded = (e: Event) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.closest('.docs-prose')) return;
    rememberImageSize(img.getAttribute('src') ?? '', img.naturalWidth, img.naturalHeight);
  };
  root.addEventListener('load', loaded, true);
  return () => root.removeEventListener('load', loaded, true);
}

/** Test seam: forget what was read from localStorage. */
export function resetImageSizes(): void {
  sizes = null;
}
