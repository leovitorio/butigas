import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: process.env.BASE_SITE || '/', // '/butigas/' no GitHub Pages (scripts/publicar.mjs)
  plugins: [react()],
  server: {
    port: 5173,
    // Mesmo repasse do vercel.json: a API pública da ANP não libera CORS
    proxy: {
      '/api/anp': {
        target: 'https://revendedoresapi.anp.gov.br',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/anp/, '/v1/glp'),
      },
    },
  },
  build: { chunkSizeWarningLimit: 700 },
});
