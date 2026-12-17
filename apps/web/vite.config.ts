import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Em desenvolvimento, /api vai para a API (porta 3000 por padrão).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.GZ_API_URL ?? 'http://127.0.0.1:3000', changeOrigin: true } },
  },
  test: { environment: 'node' },
});
