import { defineConfig } from 'vite';

export default defineConfig({
  // Keep previous builds' hashed chunks: already-open tabs import by old hash after a redeploy.
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 650, emptyOutDir: false },
  worker: { format: 'es' },
});
