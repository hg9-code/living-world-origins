import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
const repo = process.env.GITHUB_REPOSITORY?.split('/')[1];
const base = process.env.VITE_BASE_PATH ?? (repo ? `/${repo}/` : '/');
const { ORIGINS_CERT: cert, ORIGINS_KEY: key } = process.env;
if (!!cert !== !!key) throw Error('Set both ORIGINS_CERT and ORIGINS_KEY');
const https =
  cert && key
    ? { cert: readFileSync(cert), key: readFileSync(key) }
    : undefined;
export default defineConfig({
  base,
  server: {
    https,
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,key}',
        '**/.git/**',
        '**/runs/**',
        '**/*.sqlite*',
        '**/transfer.json',
        '**/control-*.json',
      ],
    },
  },
  preview: { https },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith('/three.core.js')) return 'three-core';
        },
      },
    },
  },
});
