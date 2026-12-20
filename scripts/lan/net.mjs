// LAN helpers for the demo server (M2R.1): which addresses are private,
// which local interfaces can serve the LAN, and whether a port is free.
// Private means RFC 1918 / link-local / unique-local / loopback; the demo
// server refuses to bind to anything else and refuses remote peers outside
// these ranges (it is never meant for the public internet).
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';

const v4 = (ip) => ip.split('.').map(Number);
/** Unwrap an IPv4-mapped IPv6 address (::ffff:192.168.1.5). */
export const plain = (ip = '') => (ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip);

export function isLoopback(ip) {
  ip = plain(ip);
  return ip === '::1' || (isIP(ip) === 4 && v4(ip)[0] === 127);
}
/** RFC 1918, 169.254/16, 100.64/10 (CGNAT, e.g. tethering), fc00::/7, fe80::/10 or loopback. */
export function isPrivate(ip) {
  ip = plain(ip);
  if (isLoopback(ip)) return true;
  if (isIP(ip) === 4) {
    const [a, b] = v4(ip);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (isIP(ip) === 6) {
    const h = ip.toLowerCase();
    return /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
  }
  return false;
}

/** Up, non-internal, private IPv4 addresses of this machine (LAN candidates), best first. */
export function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces()))
    for (const a of list ?? [])
      if (a.family === 'IPv4' && !a.internal && isPrivate(a.address)) out.push({ name, address: a.address, netmask: a.netmask, cidr: a.cidr });
  // Prefer 192.168/16 and 10/8 over link-local and CGNAT; skip common virtual bridges last.
  const rank = (x) => (/^(docker|br-|veth|virbr|vmnet|vboxnet|tailscale|zt)/.test(x.name) ? 2 : x.address.startsWith('169.254.') || x.address.startsWith('100.') ? 1 : 0);
  return out.sort((a, b) => rank(a) - rank(b));
}

/** Resolve '' when `port` can be bound on `host`, else the error code (EADDRINUSE, EACCES, …). */
export function portFree(port, host) {
  return new Promise((resolve) => {
    const s = createServer();
    s.once('error', (e) => resolve(e.code ?? String(e)));
    s.listen({ port, host, exclusive: true }, () => s.close(() => resolve('')));
  });
}
