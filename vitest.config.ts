import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { extensionsPlugin } from './scripts/extensions';
import { TIMEOUT_FLOOR } from './scripts/testTimeout';

export default defineConfig({
  plugins: [extensionsPlugin(__dirname)],
  resolve: {
    alias: [
      { find: /^@\/(.*)$/, replacement: resolve(__dirname, 'mobile/src/$1') },
      { find: /^@shared\/(.*)$/, replacement: resolve(__dirname, 'src/shared/$1') },
    ],
    dedupe: ['react', 'react-dom'],
  },
  test: {
    include: ['**/*.test.ts'],
    environment: 'node',
    ...(TIMEOUT_FLOOR ? { testTimeout: TIMEOUT_FLOOR, hookTimeout: TIMEOUT_FLOOR } : {}),
    env: { YOJI_DEV_OPEN: '1', YOJI_ENCRYPTION_KEY: randomBytes(32).toString('base64'), CONVEX_CLOUD_URL: 'http://127.0.0.1:3210', CONVEX_SITE_URL: 'https://example.convex.site' },
  },
});
