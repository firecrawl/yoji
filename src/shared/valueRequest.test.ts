// Value request markers: how a yoji:value marker reads, what its card sends back (where the value went, never the
// value), how your replies settle it, and the value Generate makes.
import { describe, expect, it } from 'vitest';
import { cleanCaptainText } from './captains';
import { brokenMarkers } from './ask';
import { generateValue, sha256Hex, valueCard, valueDecision, valueDecline, valueMarkers, valueReply, valueRows } from './valueRequest';

const marker = (o: unknown) => `Need a key.\n<!-- yoji:value ${JSON.stringify(o)} -->`;

describe('valueMarkers', () => {
  it('reads a request with its name, title, summary, store and route', () => {
    expect(valueMarkers(marker({ id: 'orbit-key', title: 'Orbit API key', name: 'ORBIT_API_KEY', summary: ' For the\nnightly sync. ', route: 'orders-feed', generate: true })).values).toEqual([
      { key: 'orbit-key', ref: 'orbit-key', title: 'Orbit API key', summary: 'For the nightly sync.', name: 'ORBIT_API_KEY', generate: true, store: true, route: 'orders-feed' },
    ]);
  });

  it('defaults the title to the name and the id to its slug, and stores by default', () => {
    expect(valueMarkers(marker({ name: 'ORBIT_API_KEY' })).values[0]).toMatchObject({ key: 'orbit-api-key', ref: 'orbit-api-key', title: 'ORBIT_API_KEY', store: true, generate: false });
  });

  it('skips a marker it can\'t use and says why', () => {
    const text = [marker({ name: '1BAD' }), marker({ name: 'OK', route: 'Not Valid' }), marker({ name: 'OK', store: false }), '<!-- yoji:value {nope -->', '<!-- yoji:value [1] -->'].join('\n');
    expect(valueMarkers(text).values).toEqual([]);
    expect(valueMarkers(text).broken.map((b) => b.split(': ').pop())).toEqual(['"name" isn\'t a variable name', '"route" isn\'t a route token name', 'names nowhere to put the value', 'not JSON', 'not a JSON object']);
    expect(brokenMarkers(text)).toHaveLength(5);
  });

  it('keeps the first of two markers with the same id', () => {
    expect(valueMarkers(marker({ id: 'k', name: 'A' }) + marker({ id: 'k', name: 'B' })).values.map((v) => v.name)).toEqual(['A']);
  });

  it('leaves the chat text without the marker', () => {
    expect(cleanCaptainText(marker({ name: 'ORBIT_API_KEY' }))).toBe('Need a key.');
  });
});

describe('replies', () => {
  const r = valueMarkers(marker({ id: 'orbit-key', name: 'ORBIT_API_KEY', route: 'orders-feed' })).values[0]!;

  it('names where the value went and nothing else', () => {
    expect(valueReply(r, { store: 'Vault (acme · prod · /)', route: 'orders-feed' })).toBe('set on orbit-key: saved ORBIT_API_KEY to Vault (acme · prod · /) and set it as the orders-feed route token.');
    expect(valueReply(r, { route: 'orders-feed' })).toBe('set on orbit-key: set it as the orders-feed route token.');
    expect(valueDecline(r)).toBe('no on orbit-key');
  });

  it('settles on its own replies, a decline, or an answer that names it', () => {
    expect(valueDecision('set on orbit-key: saved it', r)).toBe('set');
    expect(valueDecision('SET ON orbit-key', r)).toBe('set');
    expect(valueDecision('no on orbit-key', r)).toBe('declined');
    expect(valueDecision('orbit-key: use the old one', r)).toBe('answered');
    expect(valueDecision('set on other-key', r)).toBeNull();
    expect(valueDecision('sounds good', r)).toBeNull();
  });

  it('reads its state from your later messages, then from the outbox', () => {
    const text = marker({ id: 'orbit-key', name: 'ORBIT_API_KEY' });
    expect(valueRows(text, ['hello'])[0]!.state).toBe('open');
    expect(valueRows(text, ['hello', 'set on orbit-key: saved ORBIT_API_KEY to Vault.'])[0]!.state).toBe('set');
    const row = valueRows(text, [])[0]!;
    expect(valueCard(row, [{ text: 'set on orbit-key', key: 'k1' }])).toEqual({ phase: 'sending', reply: 'set on orbit-key', key: 'k1' });
    expect(valueCard(row, [{ text: 'no on orbit-key', key: 'k1', sent: true }]).phase).toBe('declined');
    expect(valueCard(row, [{ text: 'set on orbit-key', key: 'k1', failed: 'offline' }]).phase).toBe('error');
  });
});

describe('generateValue and sha256Hex', () => {
  it('makes 32 random bytes as base64url, different every time', () => {
    const a = generateValue(), b = generateValue();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it('hashes as lowercase hex', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
