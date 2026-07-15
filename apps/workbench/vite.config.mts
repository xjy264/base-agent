import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const workbenchDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(workbenchDir, '../..');

export default defineConfig({
  plugins: [react()],
  root: import.meta.dirname,
  resolve: {
    alias: {
      '@base-agent-core': path.join(repoRoot, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/health': runtimeProxy(),
      '/models': runtimeProxy(),
      '/agents': runtimeProxy(),
    },
  },
  build: {
    outDir: '../../dist/workbench',
    emptyOutDir: true,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});

function runtimeProxy() {
  return {
    target: process.env.BASE_AGENT_RUNTIME_TARGET ?? 'http://127.0.0.1:3000',
    changeOrigin: true,
  };
}
