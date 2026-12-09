import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { extensionsPlugin } from './scripts/extensions';

// Yoji Post: the renderer on fixed sample data (post/), for stills and videos. No Convex, Slack or agent server:
// convex/react resolves to post/fakeConvex.ts and the phone app's @/theme (which its calendar look.ts imports) to
// post/phone/rnTheme.ts. The profile, with a made-up face, is in post/fixtures.ts.
export default defineConfig({
  root: resolve(__dirname, 'post'),
  base: './',
  plugins: [extensionsPlugin(__dirname), react()],
  resolve: {
    alias: [
      { find: /^convex\/react$/, replacement: resolve(__dirname, 'post/fakeConvex.ts') },
      { find: /^@\/theme$/, replacement: resolve(__dirname, 'post/phone/rnTheme.ts') },
    ],
  },
  server: { port: 5175, strictPort: true },
  build: {
    outDir: resolve(__dirname, 'out/post'),
    emptyOutDir: true,
    // The phone page builds only where post/phone.html exists; otherwise this builds the Mac page alone.
    rollupOptions: { input: { mac: resolve(__dirname, 'post/index.html'), ...(existsSync(resolve(__dirname, 'post/phone.html')) ? { phone: resolve(__dirname, 'post/phone.html') } : {}) } },
  },
});
