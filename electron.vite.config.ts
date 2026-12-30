import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
export default defineConfig({
  main: {
    resolve: { alias: { '~': resolve('src') } },
    plugins: [externalizeDepsPlugin()],
    build: { outDir: 'build/main', rollupOptions: {
      input: { index: resolve('src/main/bootstrap.ts'), application: resolve('src/main/index.ts') },
      external: ['./application.cjs'], output: { entryFileNames: '[name].cjs', format: 'cjs' },
    } },
  },
  preload: {
    build: { outDir: 'build/preload', rollupOptions: {
      input: resolve('src/preload/index.ts'), external: ['electron'],
      output: { entryFileNames: 'index.cjs', format: 'cjs' },
    } },
  },
  renderer: {
    base: './',
    root: resolve('static/pages'),
    resolve: { alias: { '~': resolve('src') } },
    plugins: [react(), {
      name: 'multrin-dev-csp', apply: 'serve',
      transformIndexHtml(html) { return html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
        .replace("connect-src 'self'", "connect-src 'self' ws://localhost:* ws://127.0.0.1:*"); },
    }],
    build: { outDir: resolve('build/renderer'), emptyOutDir: true, minify: true, assetsInlineLimit: 0,
      rollupOptions: { input: { app: resolve('static/pages/app.html'), menu: resolve('static/pages/menu.html') } } },
  },
});
