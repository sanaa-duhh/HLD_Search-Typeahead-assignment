import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Forward all /api requests to the Express backend.
      // The backend mounts routes under /api, so no rewrite is needed.
      '/api': {
        target:    'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
