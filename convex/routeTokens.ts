// Access tokens for the HTTP routes a deployment adds (convex/extensions.ts). The owner's app computes a token's SHA-256
// on the device and sets only that here, by route name; the token itself never reaches Convex. Nothing a client can
// call reads a hash back: a route's handler checks a bearer token against it through the internal query below.
import { ConvexError, v } from 'convex/values';
import { internalQuery } from './_generated/server';
import { userMutation } from './lib';

/** A route token's name: lowercase letters, digits and dashes, starting with a letter or digit. */
export const ROUTE_TOKEN_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** A SHA-256 as lowercase hex, the only form a token is kept in. Anything else, a token pasted by mistake included, is refused. */
export const SHA256_HEX = /^[0-9a-f]{64}$/;

function check(name: string, sha256?: string): void {
  if (!ROUTE_TOKEN_NAME.test(name)) throw new ConvexError('A route token name is lowercase letters, digits and dashes.');
  if (sha256 !== undefined && !SHA256_HEX.test(sha256)) throw new ConvexError('Route tokens are kept only as a SHA-256 in lowercase hex.');
}

/** Sets the route's token to the one with this SHA-256, replacing any earlier one. Answers nothing back. */
export const set = userMutation({
  args: { name: v.string(), sha256: v.string() },
  handler: async (ctx, { name, sha256 }): Promise<null> => {
    check(name, sha256);
    const old = await ctx.db.query('routeTokens').withIndex('by_name', (q) => q.eq('name', name)).unique();
    if (old) await ctx.db.patch(old._id, { sha256, updatedAt: Date.now() });
    else await ctx.db.insert('routeTokens', { name, sha256, updatedAt: Date.now() });
    return null;
  },
});

/** Removes the route's token, so the route stops accepting any. */
export const remove = userMutation({
  args: { name: v.string() },
  handler: async (ctx, { name }): Promise<null> => {
    check(name);
    const old = await ctx.db.query('routeTokens').withIndex('by_name', (q) => q.eq('name', name)).unique();
    if (old) await ctx.db.delete(old._id);
    return null;
  },
});

/** The route's token hash, for its handler to compare against; null when none is set. Internal: no client reads it. */
export const hashOf = internalQuery({
  args: { name: v.string() },
  handler: async (ctx, { name }): Promise<string | null> => (await ctx.db.query('routeTokens').withIndex('by_name', (q) => q.eq('name', name)).unique())?.sha256 ?? null,
});
