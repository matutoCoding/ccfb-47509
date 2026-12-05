import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5199,
    host: '127.0.0.1',
    strictPort: false,
  },
  preview: {
    port: 5199,
    host: '127.0.0.1',
    strictPort: false,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 2500,
  },
});
