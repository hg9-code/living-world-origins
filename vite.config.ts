import { X509Certificate, createPrivateKey } from 'node:crypto';
import { isIP } from 'node:net';
import { relative, isAbsolute } from 'node:path';

import { realpathSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
const repo = process.env.GITHUB_REPOSITORY?.split('/')[1];
const base = process.env.VITE_BASE_PATH ?? (repo ? `/${repo}/` : '/');
export default defineConfig(({ mode, command }) => {
  const lan = mode === 'lan' && command === 'serve';
  const host = lan ? process.env.ORIGINS_HOST : undefined;
  const { ORIGINS_CERT: cert, ORIGINS_KEY: key } =
    command === 'serve' ? process.env : {};
  if (lan && (!host || ['0.0.0.0', '::', '*'].includes(host) || !cert || !key))
    throw Error(
      'dev:lan requires ORIGINS_HOST (actual LAN IP or hostname), ORIGINS_CERT and ORIGINS_KEY. See docs/LOCAL_NETWORK_TESTING.md.',
    );
  if (command === 'serve' && key) {
    const path = relative(realpathSync(process.cwd()), realpathSync(key));
    if (!isAbsolute(path) && !/^\.\.([\\/]|$)/.test(path))
      throw Error('Keep ORIGINS_KEY outside the repository');
  }
  if (!!cert !== !!key) throw Error('Set both ORIGINS_CERT and ORIGINS_KEY');
  const https =
    cert && key
      ? { cert: readFileSync(cert), key: readFileSync(key) }
      : undefined;
  if (host && https) {
    const leaf = new X509Certificate(https.cert);
    const match = isIP(host)
      ? leaf.checkIP(host)
      : leaf.checkHost(host, { subject: 'never' });
    if (!match) throw Error('Certificate SAN must cover ORIGINS_HOST: ' + host);
    if (!leaf.checkPrivateKey(createPrivateKey(https.key)))
      throw Error('ORIGINS_KEY does not match ORIGINS_CERT');
    if (
      Date.now() < Date.parse(leaf.validFrom) ||
      Date.now() > Date.parse(leaf.validTo)
    )
      throw Error('LAN certificate expired or not yet valid');
  }
  return {
    base,
    server: {
      host,
      https,
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem,key,p12,pfx,der,cer}',
          '**/.git/**',
          '**/runs/**',
          '**/*.sqlite*',
          '**/transfer.json',
          '**/control-*.json',
        ],
      },
    },
    preview: { https, host },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.endsWith('/three.core.js')) return 'three-core';
          },
        },
      },
    },
  };
});
