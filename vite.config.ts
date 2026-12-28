import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { injectPrecacheIntoDistSw } from './src/server/utils/sw-build.js';

const pkg = JSON.parse(
  fs.readFileSync(new URL('./package.json', import.meta.url), 'utf-8')
) as { version?: string };

function petaoSwPrecachePlugin(): Plugin {
  return {
    name: 'petao-sw-precache',
    apply: 'build',
    closeBundle() {
      injectPrecacheIntoDistSw(path.resolve(process.cwd(), 'dist/client'), pkg.version ?? '0.0.0');
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), petaoSwPrecachePlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version ?? '1.1.5'),
  },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (!norm.includes('/node_modules/')) return undefined;
          if (
            norm.includes('/node_modules/recharts/') ||
            norm.includes('/node_modules/d3-') ||
            norm.includes('/node_modules/victory-vendor/')
          ) {
            return 'charts';
          }
          if (norm.includes('/node_modules/lucide-react/')) {
            return 'icons';
          }
          if (
            norm.includes('/node_modules/react/') ||
            norm.includes('/node_modules/react-dom/') ||
            norm.includes('/node_modules/scheduler/') ||
            norm.includes('/node_modules/react-router') ||
            norm.includes('/node_modules/@tanstack/')
          ) {
            return 'vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4010',
        changeOrigin: true,
      },
    },
  },
});
