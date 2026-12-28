import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Sem script nem estilo embutido no HTML: a CSP não aceita "unsafe-inline".
  build: { target: 'es2023', assetsInlineLimit: 0, modulePreload: { polyfill: false }, chunkSizeWarningLimit: 900 },
  server: { host: 'localhost', port: 5173, strictPort: true, proxy: { '/api': { target: 'http://127.0.0.1:3100' } } },
});
