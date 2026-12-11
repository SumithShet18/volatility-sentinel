import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 3000,
    // A second dev server must fail instead of silently taking another port,
    // which would leave the tests waiting for a port nobody serves.
    strictPort: true,
    proxy: {
      // The address is written out so the proxy never has to resolve a name.
      '/api': 'http://127.0.0.1:3001',
      '/healthz': 'http://127.0.0.1:3001',
      '/readyz': 'http://127.0.0.1:3001',
      '/openapi.json': 'http://127.0.0.1:3001',
      '/docs': 'http://127.0.0.1:3001',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        // The route chunks stay small; the shared libraries are split into
        // their own chunks so no single file trips the size warning. Anything
        // not listed here is left to Rollup, which keeps the chunk graph
        // acyclic.
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/zod/') || id.includes('@volsentry')) return 'vendor-schema';
          if (id.includes('@radix-ui')) return 'vendor-radix';
          if (id.includes('@tanstack')) return 'vendor-query';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/react-router') ||
            id.includes('/scheduler/') ||
            id.includes('/react-is/')
          ) {
            return 'vendor-react';
          }
          if (id.includes('recharts') || id.includes('/d3-') || id.includes('victory-vendor')) {
            return 'vendor-charts';
          }
          return undefined;
        },
      },
    },
  },
});
