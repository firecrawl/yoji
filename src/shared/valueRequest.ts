// Value requests: an agent asks you for a secret or a one-off value (an API token, a key) by putting a marker in its
// message, an HTML comment Capy's markdown doesn't draw:
//
//   <!-- yoji:value {"id":"orbit-key","title":"Orbit API key","name":"ORBIT_API_KEY","summary":"For the nightly sync.","store":true} -->
//
// yoji draws a card with a masked field. What you type (or what yoji generates) goes from that field to the Mac app's
// main process and from there only where the card says: the build's secret store, and a route token's SHA-256
// (convex/routeTokens.ts). It is never sent to the agent, Convex or a log. The card then sends "set on <ref>" as your
// message, naming where the value went and never the value. The format is in docs/cards.md.
import { typedText } from './ship';

/** One value request: `name` is the variable name it's kept under, `generate` offers a random value, `store` saves it in the build's secret store, `route` sets it as that route's token. */
export interface ValueRequest { key: string; ref: string; title: string; summary: string; name: string; generate: boolean; store: boolean; route?: string }
/** A value request where it was asked: waiting on you, set (your "set on <ref>" reply), declined ("no on <ref>"), or answered in your own words ("<ref>: …"). */
export interface ValueRow extends ValueRequest { state: 'open' | 'set' | 'declined' | 'answered'; said?: string }

const MARKER = /<!--\s*yoji:value\b([\s\S]*?)-->/g;
const one = (s: unknown): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** A variable name: a letter or underscore, then letters, digits and underscores. */
export const VALUE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** A route token's name, as convex/routeTokens.ts keeps it. */
export const ROUTE_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** The longest value a card takes. */
export const VALUE_MAX = 16384;

/** Every value request in a message, in order, and why each broken marker was skipped. */
export function valueMarkers(text: string): { values: ValueRequest[]; broken: string[] } {
  const values: ValueRequest[] = [], broken: string[] = [];
  for (const [whole, json] of text.matchAll(MARKER)) {
    const skip = (why: string) => broken.push(`${whole.replace(/\s+/g, ' ').slice(0, 200)}: ${why}`);
    let v: Record<string, unknown>;
    try {
      v = JSON.parse(json!.trim()) as Record<string, unknown>;
    } catch {
      skip('not JSON');
      continue;
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      skip('not a JSON object');
      continue;
    }
    const name = one(v.name);
    if (!VALUE_NAME.test(name)) {
      skip('"name" isn\'t a variable name');
      continue;
    }
    const route = one(v.route);
    if (route && !ROUTE_NAME.test(route)) {
      skip('"route" isn\'t a route token name');
      continue;
    }
    const store = v.store !== false;
    if (!store && !route) {
      skip('names nowhere to put the value');
      continue;
    }
    const id = one(v.id) || one(v.key), title = one(v.title) || name, ref = id || slug(name), key = id || slug(name);
    if (values.some((x) => x.key === key)) continue;
    values.push({ key, ref, title, summary: one(v.summary) || one(v.context), name, generate: v.generate === true, store, ...(route ? { route } : {}) });
  }
  return { values, broken };
}

/** A message without its value markers. */
export const stripValue = (text: string): string => text.replace(MARKER, '');

/** Where a value went, as the reply names it: the store's label and where in it, and the route whose token was set. */
export interface ValuePlaced { store?: string; route?: string }

/** What the card sends once the value is placed: "set on <ref>", then where it went. Never the value, which it isn't given. */
export function valueReply(r: Pick<ValueRequest, 'ref' | 'name'>, placed: ValuePlaced): string {
  const where = [placed.store ? `saved ${r.name} to ${placed.store}` : '', placed.route ? `set it as the ${placed.route} route token` : ''].filter(Boolean).join(' and ');
  return where ? `set on ${r.ref}: ${where}.` : `set on ${r.ref}`;
}

/** What Not now sends. */
export const valueDecline = (r: Pick<ValueRequest, 'ref'>): string => `no on ${r.ref}`;

/** What one of your messages says about a value request: set, declined, answered in words, or nothing. */
export function valueDecision(text: string, r: Pick<ValueRequest, 'ref'>): Exclude<ValueRow['state'], 'open'> | null {
  const t = one(text).toLowerCase(), ref = one(r.ref).toLowerCase();
  if (t === `set on ${ref}` || t.startsWith(`set on ${ref}:`)) return 'set';
  if (t === `no on ${ref}`) return 'declined';
  return t.startsWith(`${ref}:`) && t.length > ref.length + 1 ? 'answered' : null;
}

/** The value requests in a Captain message as the chat shows them, given your messages after it (oldest first). */
export function valueRows(text: string, yours: readonly string[]): ValueRow[] {
  const typed = yours.map(typedText).filter(Boolean);
  return valueMarkers(text).values.map((r): ValueRow => {
    for (const t of typed) {
      const state = valueDecision(t, r);
      if (state) return { ...r, state, ...(state === 'answered' ? { said: t } : {}) };
    }
    return { ...r, state: 'open' };
  });
}

/** A value card's state: what the transcript says, else its newest send in the outbox, else waiting on you. */
export type ValuePhase = 'idle' | 'sending' | 'set' | 'declined' | 'answered' | 'error';
export interface ValueCardState { phase: ValuePhase; reply?: string; error?: string; key?: string }

export function valueCard(row: ValueRow, sends: readonly { text: string; key: string; sent?: boolean; failed?: string }[]): ValueCardState {
  if (row.state !== 'open') return { phase: row.state, ...(row.said ? { reply: row.said } : {}) };
  for (const p of [...sends].reverse()) {
    const state = valueDecision(typedText(p.text), row);
    if (!state) continue;
    if (p.failed) return { phase: 'error', reply: p.text, error: p.failed, key: p.key };
    return p.sent ? { phase: state, reply: p.text } : { phase: 'sending', reply: p.text, key: p.key };
  }
  return { phase: 'idle' };
}

/** A random value for a card's Generate: 32 bytes, base64url without padding. */
export function generateValue(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The SHA-256 of a value, as lowercase hex. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The secret store a build adds (src/main/valueStore.ts), as the card sees it: its name, where it saves to (`where`,
 * empty until it's set up), whether it's signed in, and the settings it asks for to know where to save.
 */
export interface ValueStoreInfo { name: string; where: string; signedIn: boolean; fields: { key: string; label: string; value: string; placeholder?: string }[] }
/** What a card can do on this device: the build's store, if it has one, and whether route tokens can be set. */
export interface ValueTargets { store: ValueStoreInfo | null; routes: boolean }
/** What the card hands the main process: the request, and the value itself (or `generate` for one made there). */
export interface ValueInput { name: string; value?: string; generate?: boolean; store: boolean; route?: string }
/** What came of it: where the value went, and what failed. The value is never in it. */
export interface ValueResult { placed: ValuePlaced; error?: string }
