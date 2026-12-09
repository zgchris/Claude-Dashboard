import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the Vite dev server serves the page and forwards /api to the
// Node server (npm run dev starts both). In production the Node server serves
// the built files from dist/client itself.
const apiPort = Number(process.env.MC_PORT ?? 4280);

export default defineConfig({
  plugins: [react()],
  define: { __STANDALONE__: 'false' },
  build: { outDir: 'dist/client', emptyOutDir: true },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
    },
  },
});
