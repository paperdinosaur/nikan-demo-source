import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const catalog = realpathSync(fileURLToPath(new URL('../catalog.json', import.meta.url)));

export default defineConfig({
  root,
  build: { target: 'es2022' },
  server: {
    fs: { allow: [root, catalog] },
    proxy: { '/api': 'http://127.0.0.1:4179' },
  },
});
