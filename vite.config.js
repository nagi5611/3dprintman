import { resolve } from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'src/index.html'),
        admin: resolve(__dirname, 'src/admin/index.html'),
        login: resolve(__dirname, 'src/login/index.html'),
        dev: resolve(__dirname, 'src/dev/index.html'),
      },
    },
  },
});
