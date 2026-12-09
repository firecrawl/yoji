import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { extensionsPlugin } from './scripts/extensions';
import { rendererCspPlugin } from './scripts/rendererCsp';

// Runs the renderer in a plain browser against the Convex URL in .env.local.
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  envDir: resolve(__dirname),
  plugins: [extensionsPlugin(__dirname), rendererCspPlugin(), react()],
  server: { port: 5174, strictPort: true },
});
