// LAN 3D demo server (Phase 12A.1R.2-OPT.4R.4-M2R.1).
//
// One process on the LAN that
//   - serves the production browser build (dist/) read-only,
//   - follows ONE Dedicated Host over loopback (GET /state each tick, GET
//     /metrics each second) and fans its sealed frames out to every
//     connected browser as Server-Sent Events, so N viewers cost the host
//     one reader;
//   - offers read-only JSON: /api/state, /api/metrics, /api/ping, and
//     accepts small per-client telemetry (/api/telemetry: FPS, draw calls…)
//     for the dashboards. Nothing here can command the world: there is no
//     route to the host's control or member endpoints, and the host itself
//     stays bound to 127.0.0.1.
// Safety: binds only to a private (RFC 1918 / link-local / ULA) or loopback
// address, never to 0.0.0.0; answers only private / loopback peers; checks
// the Host header (DNS rebinding); strict security headers; bounded
// clients, bodies and rates. Optional HTTPS with a trusted certificate
// (docs/LAN_3D_DEMO.md): plain LAN HTTP is not a secure context.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { isIP } from 'node:net';
import { isPrivate, plain } from './net.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.gz': 'application/gzip',
  '.bin': 'application/octet-stream',
};
const security = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), payment=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
const clientId = /^[a-z0-9-]{8,40}$/;
const qualities = ['DESKTOP_HIGH', 'DESKTOP_MEDIUM', 'MOBILE_LOW', 'AUTO'];

export async function startLanServer({
  bind,
  port,
  dist = 'dist',
  hostUrl = 'http://127.0.0.1:8790',
  tls,
  pollMs = 250,
  names = [],
  maxClients = 32,
  log = () => {},
}) {
  if (!bind || !isIP(bind) || ['0.0.0.0', '::'].includes(bind)) throw new Error('bind to one concrete LAN address (never 0.0.0.0)');
  if (!isPrivate(bind)) throw new Error(bind + ' is not a private or loopback address; the demo is LAN-only');
  const root = resolve(dist);
  if (!existsSync(join(root, 'index.html'))) throw new Error('no production build in ' + dist + ' (npm run build)');
  const hostOrigin = new URL(hostUrl);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostOrigin.hostname)) throw new Error('the Dedicated Host must be reached over loopback');
  const scheme = tls ? 'https' : 'http';
  const at = (h) => (isIP(h) === 6 ? '[' + h + ']' : h) + ':' + port;
  const allowedHosts = new Set([at(bind), at('localhost'), at('127.0.0.1'), ...names.map(at)]);

  const state = {
    frame: null, // JSON text of the latest host frame (with lan envelope)
    revision: 0,
    tick: -1,
    session: '',
    seq: 0,
    hostUp: false,
    hostError: 'not polled yet',
    lastFrameAt: 0,
    hostMetrics: null,
    pollMs: [],
    started: Date.now(),
    framesSent: 0,
    bytesSent: 0,
    rejectedPeers: 0,
    rejectedHosts: 0,
    disconnects: 0,
    reconnects: 0,
  };
  /** id → client record (one per open event stream). */
  const clients = new Map();

  async function poll() {
    const t0 = performance.now();
    try {
      const r = await fetch(hostOrigin.origin + '/state', { signal: AbortSignal.timeout(2000), redirect: 'error', cache: 'no-store' });
      if (!r.ok) throw new Error('host /state ' + r.status);
      const f = await r.json();
      state.pollMs.push(Math.round((performance.now() - t0) * 10) / 10);
      if (state.pollMs.length > 120) state.pollMs.shift();
      if (!state.hostUp) log('host connected: session ' + f.session + ', tick ' + f.regions[0].tick);
      state.hostUp = true;
      state.hostError = '';
      const tick = f.regions[0].tick;
      // A new world (session) replaces the old; otherwise only newer revisions.
      if (f.session === state.session && f.revision <= state.revision) return;
      if (state.session && f.session !== state.session) log('host world changed: ' + state.session + ' → ' + f.session);
      state.session = f.session;
      state.revision = f.revision;
      state.tick = tick;
      state.seq++;
      state.lastFrameAt = Date.now();
      state.frame = JSON.stringify({ ...f, lan: { at: state.lastFrameAt, seq: state.seq } });
      broadcast();
    } catch (e) {
      if (state.hostUp) log('host unreachable: ' + e.message);
      state.hostUp = false;
      state.hostError = e.message;
      for (const c of clients.values()) send(c, 'host', JSON.stringify({ up: false, error: e.message }));
    }
  }
  async function pollMetrics() {
    try {
      const r = await fetch(hostOrigin.origin + '/metrics', { signal: AbortSignal.timeout(2000), redirect: 'error', cache: 'no-store' });
      if (r.ok) state.hostMetrics = { ...(await r.json()), fetchedAt: Date.now() };
    } catch {
      /* reported through hostUp / hostError by poll() */
    }
  }
  function send(c, event, data, id) {
    const chunk = (id !== undefined ? 'id: ' + id + '\n' : '') + 'event: ' + event + '\ndata: ' + data + '\n\n';
    c.res.write(chunk);
    c.bytes += chunk.length;
    state.bytesSent += chunk.length;
  }
  function broadcast() {
    const now = Date.now();
    for (const c of clients.values()) {
      // Per-client rate (frames per second) for constrained devices.
      if (now - c.lastSent < 1000 / c.rate - 20) continue;
      c.lastSent = now;
      c.frames++;
      state.framesSent++;
      send(c, 'frame', state.frame, state.revision);
    }
  }
  const timer = setInterval(poll, pollMs);
  const metricsTimer = setInterval(pollMetrics, 1000);
  const heartbeat = setInterval(() => {
    for (const c of clients.values()) c.res.write(': keep-alive\n\n');
  }, 15000);
  await poll();
  await pollMetrics();

  // COOP only where browsers honour it (a trustworthy origin: HTTPS).
  const headers = tls ? { ...security, 'Cross-Origin-Opener-Policy': 'same-origin' } : security;
  function head(res, status, type, extra = {}) {
    res.writeHead(status, { ...headers, 'Content-Type': type, ...extra });
  }
  function json(res, status, body) {
    head(res, status, 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  }
  function stat(c) {
    const t = c.telemetry ?? {};
    return { id: c.id, address: c.address, quality: c.quality, rate: c.rate, connectedMs: Date.now() - c.since, frames: c.frames, bytes: c.bytes, userAgent: c.ua, reconnect: c.reconnect, telemetry: t, telemetryAgeMs: c.telemetryAt ? Date.now() - c.telemetryAt : null };
  }
  function metrics() {
    const sorted = [...state.pollMs].sort((a, b) => a - b);
    return {
      at: Date.now(),
      server: {
        url: scheme + '://' + at(bind) + '/',
        secure: !!tls,
        uptimeMs: Date.now() - state.started,
        clients: clients.size,
        maxClients,
        framesSent: state.framesSent,
        bytesSent: state.bytesSent,
        disconnects: state.disconnects,
        reconnects: state.reconnects,
        rejectedPeers: state.rejectedPeers,
        rejectedHosts: state.rejectedHosts,
        rss: process.memoryUsage().rss,
      },
      host: {
        up: state.hostUp,
        error: state.hostError,
        session: state.session,
        revision: state.revision,
        tick: state.tick,
        lastFrameAgeMs: state.lastFrameAt ? Date.now() - state.lastFrameAt : null,
        frameBytes: state.frame?.length ?? 0,
        pollMs: { p50: sorted[sorted.length >> 1] ?? null, max: sorted.at(-1) ?? null },
        metrics: state.hostMetrics,
      },
      clients: [...clients.values()].map(stat),
    };
  }
  async function body(req, limit) {
    let s = '';
    req.setEncoding('utf8');
    for await (const part of req) {
      s += part;
      if (s.length > limit) throw new Error('body too large');
    }
    return s;
  }
  const num = (x, lo, hi) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x * 100) / 100)) : null);
  function telemetry(raw) {
    const o = {};
    for (const [k, lo, hi] of [
      ['fps', 0, 1000],
      ['frameMs', 0, 60000],
      ['frameP95', 0, 60000],
      ['draws', 0, 1e6],
      ['triangles', 0, 1e9],
      ['patches', 0, 1e5],
      ['queue', 0, 1e5],
      ['ready', 0, 1],
      ['rttMs', 0, 60000],
      ['lagMs', -60000, 60000],
      ['tick', 0, 1e12],
      ['rejected', 0, 1e9],
      ['heapMB', 0, 1e6],
      ['terrainWorkers', 0, 64],
      ['assetsMs', 0, 1e6],
    ])
      o[k] = num(raw[k], lo, hi);
    for (const [k, max] of [
      ['state', 24],
      ['gpu', 96],
      ['streaming', 24],
      ['assets', 24],
      ['camera', 16],
      ['follow', 24],
      ['secure', 8],
    ])
      o[k] = typeof raw[k] === 'string' ? raw[k].slice(0, max) : null;
    return o;
  }
  function staticFile(req, res, url) {
    let path;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return json(res, 400, { error: 'bad path' });
    }
    if (path.includes('\0') || path.split('/').some((p) => p.startsWith('.') && p !== '')) return json(res, 404, { error: 'not found' });
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) return json(res, 404, { error: 'not found' });
    if (!existsSync(file) || statSync(file).isDirectory()) {
      // The app routes by query string: every page is index.html.
      if (extname(path)) return json(res, 404, { error: 'not found' });
      file = join(root, 'index.html');
    }
    const st = statSync(file);
    const immutable = file.startsWith(join(root, 'assets') + sep);
    head(res, 200, types[extname(file).toLowerCase()] ?? 'application/octet-stream', {
      'Content-Length': st.size,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  }

  const server = (tls ? https({ cert: tls.cert, key: tls.key, minVersion: 'TLSv1.2' }) : http()).on('request', async (req, res) => {
    try {
      const peer = plain(req.socket.remoteAddress ?? '');
      if (!isPrivate(peer)) {
        state.rejectedPeers++;
        req.socket.destroy();
        return;
      }
      if (!allowedHosts.has(String(req.headers.host ?? '').toLowerCase())) {
        state.rejectedHosts++;
        return json(res, 421, { error: 'unexpected Host header; open the printed URL' });
      }
      const url = new URL(req.url ?? '/', scheme + '://' + at(bind));
      if (url.pathname.startsWith('/api/')) {
        if (req.method === 'GET' && url.pathname === '/api/state') return state.frame ? json(res, 200, state.frame) : json(res, 503, { error: 'no frame from the host yet: ' + state.hostError });
        if (req.method === 'GET' && url.pathname === '/api/metrics') return json(res, 200, metrics());
        if (req.method === 'GET' && url.pathname === '/api/ping') return json(res, 200, { t: Date.now() });
        if (req.method === 'GET' && url.pathname === '/api/events') {
          const id = url.searchParams.get('client') ?? '';
          if (!clientId.test(id)) return json(res, 400, { error: 'client id' });
          if (clients.size >= maxClients && !clients.has(id)) return json(res, 503, { error: 'too many viewers' });
          const quality = qualities.includes(url.searchParams.get('quality')) ? url.searchParams.get('quality') : 'AUTO';
          const rate = [1, 2, 4].includes(Number(url.searchParams.get('rate'))) ? Number(url.searchParams.get('rate')) : 4;
          const old = clients.get(id);
          if (old) old.res.end();
          const reconnect = !!old || req.headers['last-event-id'] !== undefined;
          if (reconnect) state.reconnects++;
          head(res, 200, 'text/event-stream; charset=utf-8', { 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
          res.write('retry: 1500\n\n');
          const c = { id, res, address: peer, quality, rate, since: Date.now(), frames: 0, bytes: 0, lastSent: 0, ua: String(req.headers['user-agent'] ?? '').slice(0, 120), telemetry: null, telemetryAt: 0, reconnect, posts: [] };
          clients.set(id, c);
          log(`viewer ${id.slice(0, 8)} connected from ${peer} (${quality}, ${rate}/s${reconnect ? ', reconnect' : ''}); ${clients.size} connected`);
          // A (re)connecting viewer gets the current world at once.
          send(c, 'host', JSON.stringify({ up: state.hostUp, error: state.hostError }));
          if (state.frame) {
            c.frames++;
            c.lastSent = Date.now();
            state.framesSent++;
            send(c, 'frame', state.frame, state.revision);
          }
          req.on('close', () => {
            if (clients.get(id) === c) {
              clients.delete(id);
              state.disconnects++;
              log(`viewer ${id.slice(0, 8)} disconnected; ${clients.size} connected`);
            }
          });
          return;
        }
        if (req.method === 'POST' && url.pathname === '/api/telemetry') {
          if (req.headers.origin && req.headers.origin !== scheme + '://' + req.headers.host) return json(res, 403, { error: 'origin' });
          const data = JSON.parse(await body(req, 2048));
          const c = clients.get(String(data.client));
          if (!c) return json(res, 404, { error: 'unknown viewer' });
          const now = Date.now();
          c.posts = c.posts.filter((t) => now - t < 10000);
          if (c.posts.length >= 10) return json(res, 429, { error: 'slow down' });
          c.posts.push(now);
          c.telemetry = telemetry(data);
          c.telemetryAt = now;
          res.writeHead(204, headers);
          return res.end();
        }
        return json(res, req.method === 'GET' || req.method === 'POST' ? 404 : 405, { error: 'read-only demo API' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'read-only' });
      return staticFile(req, res, url);
    } catch (e) {
      if (!res.headersSent) json(res, 400, { error: String(e.message).slice(0, 80) });
      else res.end();
    }
  });
  server.maxConnections = 128;
  server.headersTimeout = 10000;
  server.requestTimeout = 0; // event streams stay open
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen({ port, host: bind, exclusive: true }, ok);
  });
  return {
    server,
    url: scheme + '://' + at(bind) + '/',
    metrics,
    clients,
    async close() {
      clearInterval(timer);
      clearInterval(metricsTimer);
      clearInterval(heartbeat);
      for (const c of clients.values()) c.res.end();
      clients.clear();
      await new Promise((r) => server.close(r));
      server.closeAllConnections?.();
    },
  };
}
