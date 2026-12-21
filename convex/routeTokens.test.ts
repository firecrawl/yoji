// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Route tokens: the deployment keeps only a SHA-256 per route name, set by the owner, refuses anything that isn't one
// (so a token pasted by mistake never lands in a document), and no function a client can call reads one back.
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';
import * as routeTokens from './routeTokens';

const modules = import.meta.glob('./**/*.ts');
const CANARY = 'canary-Zq7fVb2LmW9xKp4R-secret-value';
const HASH = 'a'.repeat(64), HASH2 = 'b'.repeat(64);

afterEach(() => vi.unstubAllEnvs());

describe('routeTokens', () => {
  it('sets, replaces and removes a route token by name', async () => {
    const t = convexTest(schema, modules);
    expect(await t.mutation(api.routeTokens.set, { name: 'orders-feed', sha256: HASH })).toBeNull();
    expect(await t.query(internal.routeTokens.hashOf, { name: 'orders-feed' })).toBe(HASH);
    await t.mutation(api.routeTokens.set, { name: 'orders-feed', sha256: HASH2 });
    expect(await t.run((ctx) => ctx.db.query('routeTokens').collect())).toEqual([expect.objectContaining({ name: 'orders-feed', sha256: HASH2 })]);
    await t.mutation(api.routeTokens.remove, { name: 'orders-feed' });
    expect(await t.query(internal.routeTokens.hashOf, { name: 'orders-feed' })).toBeNull();
  });

  it('refuses anything but a lowercase hex SHA-256, so a plain token never reaches a document', async () => {
    const t = convexTest(schema, modules);
    for (const sha256 of [CANARY, HASH.toUpperCase(), HASH.slice(1), `${HASH} `, '']) await expect(t.mutation(api.routeTokens.set, { name: 'orders-feed', sha256 })).rejects.toThrow(/SHA-256/);
    await expect(t.mutation(api.routeTokens.set, { name: 'Task Read', sha256: HASH })).rejects.toThrow(/name/);
    const docs = await t.run((ctx) => ctx.db.query('routeTokens').collect());
    expect(docs).toEqual([]);
    expect(JSON.stringify(docs)).not.toContain(CANARY);
  });

  it('lets only the owner set or remove one', async () => {
    vi.stubEnv('YOJI_DEV_OPEN', '');
    const t = convexTest(schema, modules);
    const { owner, stranger } = await t.run(async (ctx) => {
      const owner = await ctx.db.insert('users', { email: 'owner@example.com' }), stranger = await ctx.db.insert('users', { email: 'x@example.com' });
      await ctx.db.insert('owner', { userId: owner, at: 0 });
      const s = (userId: typeof owner) => ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 1e9 });
      return { owner: { userId: owner, session: await s(owner) }, stranger: { userId: stranger, session: await s(stranger) } };
    });
    const as = (u: { userId: string; session: string }) => t.withIdentity({ subject: u.userId + '|' + u.session });
    await expect(t.mutation(api.routeTokens.set, { name: 'orders-feed', sha256: HASH })).rejects.toThrow('Sign in to yoji');
    await expect(as(stranger).mutation(api.routeTokens.set, { name: 'orders-feed', sha256: HASH })).rejects.toThrow('Sign in to yoji');
    await expect(as(stranger).mutation(api.routeTokens.remove, { name: 'orders-feed' })).rejects.toThrow('Sign in to yoji');
    await as(owner).mutation(api.routeTokens.set, { name: 'orders-feed', sha256: HASH });
    expect(await t.query(internal.routeTokens.hashOf, { name: 'orders-feed' })).toBe(HASH);
  });

  it('answers a set with nothing, and has no client query that reads a hash', async () => {
    const exported = Object.entries(routeTokens).filter(([, f]) => typeof f === 'function' || (typeof f === 'object' && f !== null && 'isRegistered' in (f as object)));
    const visible = exported.flatMap(([name, f]) => ((f as { isPublic?: boolean; isQuery?: boolean }).isPublic ? [`${name}:${(f as { isQuery?: boolean }).isQuery ? 'query' : 'mutation'}`] : []));
    expect(visible.sort()).toEqual(['remove:mutation', 'set:mutation']);
    expect((routeTokens.hashOf as unknown as { isInternal?: boolean }).isInternal).toBe(true);
  });
});
