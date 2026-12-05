import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  // 相对路径：同一份产物既能放在 GitHub Pages 的子路径下，也能被 Tauri 直接加载
  base: './',
  plugins: [preact()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true },
  build: { outDir: 'dist', target: 'es2020' },
  test: { testTimeout: 60000 },
});
