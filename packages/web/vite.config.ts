import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export default defineConfig({
  plugins: [react()],
  define: {
    __MIDDEN_MODE__: JSON.stringify('server'),
    __MIDDEN_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rolldownOptions: {
      output: {
        // Keep everything the first page needs in one file. Without this, code shared with a
        // lazy chunk (kiosks, the replay) is split into extra files the page loads up front,
        // which costs a request each and repeats their export lists.
        codeSplitting: { groups: [{ name: 'index', tags: ['$initial'] }] },
      },
    },
  },
  server: {
    proxy: {
      // The sync socket lives at /api/ws and must come first. Vite walks these entries in order
      // and stops at the first one whose path matches, but only proxies the upgrade when that
      // entry sets `ws`. Behind a plain '/api' entry the upgrade is neither proxied nor refused:
      // the socket is left hanging and the client sits on "connecting".
      '/api/ws': { target: 'ws://localhost:8080', ws: true },
      '/api': 'http://localhost:8080',
    },
  },
});
