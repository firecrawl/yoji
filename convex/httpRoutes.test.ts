// @vitest-environment edge-runtime
// convex/http.ts serves a deployment's extension routes beside yoji's own, and none without extensions.
import { httpActionGeneric } from 'convex/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

async function routes(values: unknown): Promise<string[]> {
  vi.resetModules();
  vi.doMock('@extensions/convex', () => ({ default: values }));
  const http = (await import('./http')).default;
  return http.getRoutes().map(([path, method]) => `${method} ${path}`);
}

afterEach(() => {
  vi.doUnmock('@extensions/convex');
  vi.resetModules();
});

describe('extension routes', () => {
  it('adds no route without extensions', async () => {
    const none = await routes({});
    expect(none).toEqual(expect.arrayContaining(['GET /privacy', 'GET /inbox/image', 'POST /slack/events']));
    expect(await routes({ routes: [] })).toEqual(none);
  });

  it('adds a deployment’s routes beside yoji’s own', async () => {
    const none = await routes({});
    const handler = httpActionGeneric(async () => new Response('ok'));
    const added = await routes({ routes: [{ path: '/extra/read', method: 'GET', handler }] });
    expect(added.filter((r) => !none.includes(r))).toEqual(['GET /extra/read']);
    expect(none.every((r) => added.includes(r))).toBe(true);
  });
});
