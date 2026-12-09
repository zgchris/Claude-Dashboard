import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Builds the demo as a self-contained page (no Node server), for hosting as a
// Claude artifact or any static host: `npm run build:artifact` → dist-artifact/.
const shim = (name: string) => fileURLToPath(new URL(`./src/standalone/shims/${name}.ts`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    __STANDALONE__: 'true',
    'process.platform': JSON.stringify('browser'),
  },
  resolve: {
    alias: {
      'node:events': shim('events'),
      'node:path': shim('path'),
      'node:crypto': shim('crypto'),
    },
  },
  build: { outDir: 'dist-artifact', emptyOutDir: true },
});
