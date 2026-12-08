import { defineConfig } from 'vite';
import { resolve } from 'node:path';

/*
 * Watch mode must never empty the output directory.
 *
 * `devvit playtest` watches `dist/client` and uploads whatever is in it. If
 * vite wipes the directory at the start of a rebuild, playtest can package the
 * hole, and the post then fails with "failed to get webview assets ... path:
 * index.html" until something writes index.html back. A one-shot build still
 * cleans, because nothing is watching it.
 */
const watching = process.argv.includes('--watch') || process.argv.includes('-w');

// Two web-view entry points, both bundled self-contained: Devvit uploads
// `dist/client` wholesale and the post iframe cannot reach a CDN.
export default defineConfig({
  root: resolve(__dirname, 'src/client'),
  base: './',
  build: {
    outDir: resolve(__dirname, 'dist/client'),
    emptyOutDir: !watching,
    target: 'es2020',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'src/client/index.html'),
        editor: resolve(__dirname, 'src/client/editor.html'),
      },
    },
  },
});
