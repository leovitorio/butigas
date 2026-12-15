import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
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
