import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5177,
    strictPort: true,
    proxy: {
      '/ws': {
        target: 'ws://127.0.0.1:5178',
        ws: true,
      },
    },
  },
  assetsInclude: ['**/*.glb'],
});
