import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  root: 'frontend', plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true, rollupOptions: { output: { manualChunks(id) { if (id.includes('/katex/')) return 'math'; if (id.includes('/highlight.js/') || id.includes('/lowlight/')) return 'highlight'; } } } },
  server: { host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:8080' } },
});
