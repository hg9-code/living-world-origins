import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import {
  mkdirSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
export function requireOk(value, reason = 'Rejected') {
  if (!value) throw Error(reason);
}

export function vaultPath(dir) {
  const base =
    process.env.LOCALAPPDATA ||
    process.env.XDG_STATE_HOME ||
    join(homedir(), '.local', 'state');
  const path = resolve(
    process.env.HOST_VAULT || join(base, 'living-world-origins', 'authority'),
  );
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const real = realpathSync(path);
  if (dir) {
    const delta = relative(realpathSync(dir), real);
    requireOk(
      isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep),
      'HOST_VAULT must be outside the world directory',
    );
  }
  return real;
}
export function transport(bind, url, env) {
  if (url) {
    const u = new URL(url);
    requireOk(
      !u.username &&
        !u.password &&
        u.origin === url &&
        (u.protocol === 'https:' ||
          (u.protocol === 'http:' && u.hostname === '127.0.0.1')),
      'Use HTTPS outside IPv4 loopback; provide an origin without trailing slash',
    );
  }
  const tls = !!(env.HOST_CERT || env.HOST_TLS_KEY);
  requireOk(
    bind === '127.0.0.1' || tls,
    'LAN requires HOST_CERT and HOST_TLS_KEY',
  );
  requireOk(
    env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
    'Certificate verification required',
  );
  const server = tls
    ? https({
        cert: readFileSync(env.HOST_CERT),
        key: readFileSync(env.HOST_TLS_KEY),
        minVersion: 'TLSv1.2',
      })
    : http();
  server.maxConnections = 64;
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  return { server, tls };
}
const credential = (port) => join(vaultPath(), 'control-' + port + '.json');
export function publishControl(port, tls) {
  const token = randomBytes(32).toString('hex');
  const path = credential(port),
    temp = path + '.' + process.pid;
  writeFileSync(temp, JSON.stringify({ token, tls }), {
    mode: 0o600,
    flag: 'wx',
  });
  renameSync(temp, path);
  return token;
}
export function controlEndpoint(port) {
  const { token, tls } = JSON.parse(readFileSync(credential(port), 'utf8'));
  return {
    token,
    url: (tls ? 'https' : 'http') + '://127.0.0.1:' + port + '/control',
  };
}
export function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !b) return false;
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
