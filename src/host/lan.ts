// LAN 3D demo observer (Phase 12A.1R.2-OPT.4R.4-M2R.1): `?demo=planet |
// terrain | wildlife | vehicles | workers | multiplayer`, served by
// scripts/lan/server.mjs (npm run demo:lan).
//
// A read-only view of ONE authoritative world: every viewer receives the
// Dedicated Host's sealed frames (world session, seed, version, rules,
// tick, NPCs, wildlife, vessels with passengers and cargo, region owners
// and epochs) as Server-Sent Events, validates them with the existing
// ClientReconnectionManager (same world, never older: stale frames are
// rejected and counted) and renders them with the shared planet renderer.
// Camera, zoom, follow target and quality are local to this viewer and
// never sent to the world. There is no command path: the page can only
// read state and post its own render telemetry for the dashboards.
// Works on plain-HTTP LAN pages (no Web Crypto, no SharedArrayBuffer).
import { authority } from '../biosphere/authority';
import { HabitatGlobe } from '../biosphere/globe';
import { loadLibrary, type Library } from '../biosphere/library';
import '../planet/planet.css';
import { render } from '../planet/render';
import { ClientReconnectionManager, type Frame } from './client';

type LanFrame = Frame & { lan?: { at: number; seq: number } };
type Wild = { id: string; species: string };
type Ship = { id: string; type: string; passengers: { id: string }[]; animals: { id: string }[]; cargo: { type: string; qty: number }[]; status: string };
type Metrics = {
  server: { clients: number; framesSent: number; bytesSent: number; secure: boolean; reconnects: number; disconnects: number };
  host: {
    up: boolean;
    error: string;
    tick: number;
    frameBytes: number;
    pollMs: { p50: number | null; max: number | null };
    metrics: null | {
      tick: number;
      tickMs: number;
      step: { last: number; p50: number | null; p95: number | null; max: number | null };
      skipped: number;
      queueDepth: number;
      memory: { rss: number; heapUsed: number };
      regions: { id: string; owner: string; epoch: number; actors: number; wildlife: number; vessels: number }[];
      planner: {
        kind: string;
        threads: number;
        submitted: number;
        finished: number;
        failed: number;
        timeouts: number;
        cancelled: number;
        crashes: number;
        queued: number;
        running: number;
        pending: number;
        searchMs: { n: number; p50: number | null; max: number | null };
        queueMs: { n: number; p50: number | null; max: number | null };
        cpuMs: { n: number; p50: number | null; max: number | null };
        maxSliceMs: number | null;
        workers: { id: number; ready: boolean; jobs: number; job: string | null; runningMs: number; uptimeMs: number }[];
        memory: { id: number; usedHeap: number | null; totalHeap: number | null }[];
      };
    };
  };
  clients: { id: string; address: string; quality: string; rate: number; connectedMs: number; frames: number; userAgent: string; reconnect: boolean; telemetry: Record<string, number | string | null> | null; telemetryAgeMs: number | null }[];
};

const demos = ['planet', 'terrain', 'wildlife', 'vehicles', 'workers', 'multiplayer'] as const;
const qualities = ['AUTO', 'DESKTOP_HIGH', 'DESKTOP_MEDIUM', 'MOBILE_LOW'];
const mb = (b: number | null | undefined) => (b == null ? '—' : (b / 1048576).toFixed(1) + ' MB');
const ms = (x: number | null | undefined) => (x == null ? '—' : x.toFixed(1) + ' ms');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A per-tab viewer id: not a secret, so no Web Crypto (works on LAN HTTP). */
function viewerId() {
  const old = sessionStorage.getItem('origins-viewer');
  if (old && /^[a-z0-9-]{8,40}$/.test(old)) return old;
  const bytes = new Uint8Array(8);
  if (typeof globalThis.crypto?.getRandomValues === "function") crypto.getRandomValues(bytes);
  else for (let i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
  const id = 'v-' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem('origins-viewer', id);
  return id;
}

export async function lanDemo(kind: string | null) {
  const query = new URLSearchParams(location.search);
  const demo = (demos as readonly string[]).includes(kind ?? '') ? (kind as (typeof demos)[number]) : 'planet';
  const qualityName = qualities.includes(query.get('quality') ?? '') ? query.get('quality')! : 'AUTO';
  const coarse = matchMedia('(pointer:coarse)').matches;
  // Mobile viewers take fewer frames per second (presentation interpolates).
  const rate = qualityName === 'MOBILE_LOW' || (qualityName === 'AUTO' && coarse) ? 2 : 4;
  const id = viewerId();
  document.body.className = 'planet lan';
  document.body.innerHTML = `<article><section class="space"><canvas aria-label="Hành tinh 3D (chế độ quan sát)"></canvas>
  <div class="top"><small>LAN · chỉ quan sát</small></div></section>
  <section class="desk"><a href="./?demo=planet">← Planet</a><h1>Thế giới chung</h1>
  <p id="notice" role="status">Đang kết nối…</p>
  <p id="world"></p>
  <label>Góc nhìn <select id="camera"><option value="planet">Hành tinh</option><option value="region">Khu vực</option><option value="follow">Theo dõi</option><option value="first">Góc mắt</option><option value="free">Tự do</option><option value="ground">Mặt đất</option></select></label>
  <label>Đối tượng <select id="target"></select></label>
  <label>Chất lượng <select id="quality">${qualities.map((q) => `<option${q === qualityName ? ' selected' : ''}>${q}</option>`).join('')}</select></label>
  <p class="demos">${demos.map((d) => `<a href="?demo=${d}${qualityName !== 'AUTO' ? '&quality=' + qualityName : ''}">${d}</a>`).join(' · ')}</p>
  <details id="vessels-panel"${demo === 'vehicles' ? ' open' : ''}><summary>Tàu, hành khách, hàng hóa</summary><pre id="vessels"></pre></details>
  <details id="client-panel"${demo === 'workers' || demo === 'multiplayer' ? ' open' : ''}><summary>Hiệu năng máy này</summary><pre id="client"></pre></details>
  <details id="host-panel"${demo === 'workers' ? ' open' : ''}><summary>Dedicated Host</summary><pre id="host"></pre></details>
  <details id="workers-panel"${demo === 'workers' ? ' open' : ''}><summary>Giám sát worker (dev)</summary><pre id="workers"></pre></details>
  <details id="clients-panel"${demo === 'multiplayer' ? ' open' : ''}><summary>Các máy đang xem</summary><pre id="clients"></pre></details>
  <details${demo === 'planet' ? ' open' : ''}><summary>Vùng và quyền sở hữu</summary><pre id="regions"></pre></details>
  </section></article>`;
  const $ = <E extends Element>(s: string) => document.querySelector<E>(s)!;
  const notice = $('#notice'),
    target = $<HTMLSelectElement>('#target'),
    camera = $<HTMLSelectElement>('#camera');
  $<HTMLSelectElement>('#quality').onchange = (e) => {
    const q = new URLSearchParams(location.search);
    q.set('quality', (e.target as HTMLSelectElement).value);
    location.search = q.toString();
  };

  const client = new ClientReconnectionManager();
  let rejected = 0,
    state = 'connecting',
    hostLink = 'unknown',
    lastFrameAt = 0,
    lagMs: number | null = null,
    offsetMs = 0,
    rttMs: number | null = null;
  /** Accept a frame: same world and never older (else counted as rejected). */
  const accept = (f: LanFrame) => {
    const prev = client.current;
    if (prev && f.session !== prev.session) {
      // The host now serves another world: start over with it.
      notice.textContent = 'Host đổi thế giới — tải lại…';
      location.reload();
      return false;
    }
    if (prev && f.revision <= prev.revision) {
      rejected++;
      return false;
    }
    try {
      client.accept(f);
    } catch {
      rejected++;
      return false;
    }
    lastFrameAt = performance.now();
    if (f.lan) lagMs = Date.now() + offsetMs - f.lan.at;
    return true;
  };
  const first = await fetch('/api/state', { cache: 'no-store' });
  if (!first.ok) {
    notice.textContent = 'Host chưa sẵn sàng: ' + (await first.text()).slice(0, 120);
    setTimeout(() => location.reload(), 3000);
    return;
  }
  accept(await first.json());
  const f0 = client.current!;

  notice.textContent = 'Đang tải thư viện GLB…';
  const t0 = performance.now();
  let library: Library | undefined;
  let assets = 'loading';
  try {
    library = await loadLibrary();
    assets = 'ready';
  } catch (e) {
    // Required assets: shown as missing, never replaced by primitives.
    assets = 'failed';
    notice.textContent = 'Không tải được GLB: ' + String((e as Error).message ?? e);
  }
  const assetsMs = performance.now() - t0;
  const globe = new HabitatGlobe(f0.radius, f0.seed, f0.world);
  const screen = render($('canvas'), globe, () => client.current!.regions, () => target.value, true, true, library);

  // Targets: NPCs, wildlife and vessels of the current world.
  const fill = () => {
    const f = client.current!;
    const groups: [string, string[]][] = [
      ['NPC', f.regions.flatMap((r) => r.actors.map((a) => a.id))],
      ['Động vật', f.regions.flatMap((r) => ((r as { wildlife?: Wild[] }).wildlife ?? []).map((x) => x.id))],
      ['Tàu', f.regions.flatMap((r) => ((r as { vessels?: Ship[] }).vessels ?? []).map((v) => v.id))],
    ];
    const key = groups.map(([, l]) => l.join()).join('|');
    if (target.dataset.key === key) return;
    const keep = target.value;
    target.innerHTML = groups.map(([label, l]) => `<optgroup label="${label}">${l.map((x) => `<option>${esc(x)}</option>`).join('')}</optgroup>`).join('');
    target.dataset.key = key;
    if (keep) target.value = keep;
  };
  fill();
  const ships = () => client.current!.regions.flatMap((r) => (r as { vessels?: Ship[] }).vessels ?? []);
  const wilds = () => client.current!.regions.flatMap((r) => (r as { wildlife?: Wild[] }).wildlife ?? []);
  // The demo's starting view (local to this viewer).
  const start: Record<string, () => [string, string | undefined]> = {
    planet: () => ['planet', undefined],
    terrain: () => ['ground', 'Kin-B1'],
    wildlife: () => ['follow', wilds().find((x) => ['gull', 'finch', 'chough'].includes(x.species))?.id],
    vehicles: () => ['follow', ships().find((v) => v.type === 'SAILBOAT')?.id ?? ships()[0]?.id],
    workers: () => ['planet', undefined],
    multiplayer: () => ['region', 'Kin-C1'],
  };
  const [mode, focus] = start[demo]();
  if (focus) target.value = focus;
  camera.value = mode;
  screen.view(mode);
  if (mode === 'follow') screen.follow();
  camera.onchange = () => screen.view(camera.value);

  // Frame timing of this viewer (presentation only).
  const frames: number[] = [];
  let last = performance.now();
  const loop = (t: number) => {
    frames.push(t - last);
    if (frames.length > 240) frames.shift();
    last = t;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // Live frames.
  let stream: EventSource | null = null;
  const connect = () => {
    const es = new EventSource(`/api/events?client=${id}&quality=${qualityName}&rate=${rate}`);
    stream = es;
    es.onopen = () => (state = 'connected');
    es.addEventListener('frame', (e) => {
      if (accept(JSON.parse((e as MessageEvent).data))) fill();
    });
    es.addEventListener('host', (e) => {
      const h = JSON.parse((e as MessageEvent).data) as { up: boolean; error: string };
      hostLink = h.up ? 'up' : 'down: ' + h.error;
    });
    es.onerror = () => {
      // EventSource reconnects by itself (Last-Event-ID); the server then
      // sends the current frame. A closed stream is reopened here.
      state = 'reconnecting';
      if (es.readyState === EventSource.CLOSED && stream === es) setTimeout(connect, 2000);
    };
  };
  connect();
  /** Drop the stream and reconnect (test hook: a lost connection). */
  const drop = () => {
    stream?.close();
    stream = null;
    state = 'reconnecting';
    setTimeout(connect, 1500);
  };

  // Clock offset and round trip to the LAN server (for the sync delay):
  // the offset of the fastest of the recent pings (a busy main thread
  // inflates a round trip and would skew the offset).
  const pings: { rtt: number; offset: number }[] = [];
  const ping = async () => {
    try {
      const a = performance.now();
      const r = await (await fetch('/api/ping', { cache: 'no-store' })).json();
      const b = performance.now();
      const wall = Date.now() - (performance.now() - b);
      rttMs = Math.round(b - a);
      pings.push({ rtt: b - a, offset: r.t - (wall - (b - a) / 2) });
      if (pings.length > 8) pings.shift();
      offsetMs = [...pings].sort((x, y) => x.rtt - y.rtt)[0].offset;
    } catch {
      rttMs = null;
    }
  };
  for (let i = 0; i < 3; i++) await ping();

  const sorted = () => [...frames].sort((a, b) => a - b);
  const telemetry = () => {
    const s = sorted();
    const p = screen.profile();
    const tiles = screen.terrain() as undefined | { shown: number; streaming: { mode: string; fallbackReason: string; workers: number; workersReady: number; queued: number; inflight: number; ready: number; completed: number; failures: number; restarts: number; props: number; workerMs: number; mainBuilds: number }; pending: number; propsPending: number; lastLatencyMs: number; avgBuildMs: number; cached: number };
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return {
      fps: s.length ? 1000 / (s.reduce((a, b) => a + b, 0) / s.length) : 0,
      frameMs: s[s.length >> 1] ?? 0,
      frameP95: s[Math.floor(s.length * 0.95)] ?? 0,
      draws: p.renderer.calls,
      triangles: p.renderer.triangles,
      patches: tiles?.shown ?? screen.detail(),
      queue: tiles ? tiles.streaming.queued + tiles.streaming.inflight : 0,
      ready: tiles ? (tiles.shown ? 1 - tiles.pending / Math.max(1, tiles.shown + tiles.pending) : 0) : 1,
      rttMs,
      lagMs,
      tick: client.current!.regions[0].tick,
      rejected,
      heapMB: mem ? mem.usedJSHeapSize / 1048576 : null,
      terrainWorkers: tiles?.streaming.workers ?? 0,
      assetsMs,
      state,
      gpu: String(p.renderer.gl.renderer),
      streaming: tiles?.streaming.mode ?? 'none',
      assets,
      camera: camera.value,
      follow: target.value,
      secure: String(isSecureContext),
      tiles,
    };
  };
  const report = async () => {
    const t = telemetry();
    const f = client.current!;
    const age = lastFrameAt ? performance.now() - lastFrameAt : null;
    $('#world').textContent = `Thế giới ${f.session.slice(0, 8)} · seed ${f.seed} · R${f.radius} · v${f.version ?? 1} · ${f.world ? Object.values(f.world).filter((x) => typeof x === 'string').join(' / ') : 'legacy'}`;
    notice.textContent = `${state === 'connected' ? 'Đã kết nối' : state === 'reconnecting' ? 'Mất kết nối — đang nối lại…' : state} · tick ${f.regions[0].tick} · rev ${f.revision} · host ${hostLink}${age !== null && age > 3000 ? ' · khung cũ ' + (age / 1000).toFixed(0) + ' s' : ''}`;
    const st = t.tiles?.streaming;
    $('#client').textContent = [
      `FPS ${t.fps.toFixed(1)} · khung p50 ${ms(t.frameMs)} · p95 ${ms(t.frameP95)}`,
      `Draw calls ${t.draws} · tam giác ${t.triangles.toLocaleString()}`,
      `Patch địa hình ${t.patches} · hàng đợi streaming ${t.queue} · patch hiển thị sẵn sàng ${(t.ready * 100).toFixed(0)} %`,
      `GLB ${assets}${assets === 'ready' ? ' (' + library!.files + ' tệp, ' + mb(library!.bytes) + ', ' + assetsMs.toFixed(0) + ' ms)' : ''}`,
      `Mạng: ${state} · RTT ${rttMs ?? '—'} ms · trễ đồng bộ ${lagMs === null ? '—' : lagMs.toFixed(0) + ' ms'} · khung bị từ chối ${rejected}`,
      `Chất lượng ${qualityName} · ${rate} khung/s · GPU ${t.gpu} · secure context ${isSecureContext}${t.heapMB ? ' · JS heap ' + t.heapMB.toFixed(0) + ' MB' : ''}`,
    ].join('\n');
    $('#vessels').textContent =
      ships()
        .map((v) => `${v.id} ${v.type} · ${v.status}\n  NPC: ${v.passengers.map((p) => p.id).join(', ') || '—'}\n  Động vật: ${v.animals.map((a) => a.id).join(', ') || '—'}\n  Hàng: ${v.cargo.map((c) => c.type + ' ×' + c.qty).join(', ') || '—'}`)
        .join('\n') || 'Không có tàu';
    $('#regions').textContent = f.regions.map((r) => `${r.id} · chủ ${r.owner.slice(0, 8)} · epoch ${(r as { epoch?: number }).epoch ?? '—'} · NPC ${r.actors.length} · động vật ${((r as { wildlife?: Wild[] }).wildlife ?? []).length} · tàu ${((r as { vessels?: Ship[] }).vessels ?? []).length}`).join('\n');
    try {
      const { tiles: _omit, ...post } = t;
      void _omit;
      await fetch('/api/telemetry', { method: 'POST', body: JSON.stringify({ client: id, ...post }), headers: { 'Content-Type': 'application/json' } });
      const m: Metrics = await (await fetch('/api/metrics', { cache: 'no-store' })).json();
      const h = m.host.metrics;
      $('#host').textContent = h
        ? [
            `Tick ${h.tick} (mỗi ${h.tickMs} ms) · thời gian tick last/p50/p95/max ${ms(h.step.last)} / ${ms(h.step.p50)} / ${ms(h.step.p95)} / ${ms(h.step.max)}`,
            `Bỏ tick ${h.skipped} · hàng đợi ${h.queueDepth} · RSS ${mb(h.memory.rss)} · heap ${mb(h.memory.heapUsed)}`,
            `Planner ${h.planner.kind} · ${h.planner.pending} yêu cầu trong world · đang chờ ${h.planner.queued} · đang chạy ${h.planner.running}`,
            `Người xem ${m.server.clients} · khung đã gửi ${m.server.framesSent} · ${mb(m.server.bytesSent)} · kết nối lại ${m.server.reconnects}`,
            `LAN server ← host: ${m.host.up ? 'up' : 'down ' + m.host.error} · đọc /state p50 ${ms(m.host.pollMs.p50)} · khung ${(m.host.frameBytes / 1024).toFixed(0)} KB`,
          ].join('\n')
        : 'Chưa có số liệu host';
      const pl = h?.planner;
      $('#workers').textContent = [
        'HOST (Dedicated Host, Node):',
        pl
          ? `  planner ${pl.kind}${pl.kind === 'workers' ? ' · ' + pl.threads + ' luồng' : ' (fallback trên luồng host, lát tối đa ' + ms(pl.maxSliceMs) + ')'}\n  đã nhận ${pl.submitted} · xong ${pl.finished} · lỗi ${pl.failed} · timeout ${pl.timeouts} · hủy ${pl.cancelled} · crash ${pl.crashes}\n  đang chạy ${pl.running} · chờ ${pl.queued}\n  thời gian chờ p50/max ${ms(pl.queueMs.p50)} / ${ms(pl.queueMs.max)} · tìm tuyến p50/max ${ms(pl.searchMs.p50)} / ${ms(pl.searchMs.max)} · CPU worker p50 ${ms(pl.cpuMs.p50)}\n` +
            (pl.workers.length ? pl.workers.map((w) => `  worker #${w.id} ${w.ready ? 'sẵn sàng' : 'đang khởi động'} · ${w.job ? 'đang chạy ' + w.job + ' (' + w.runningMs + ' ms)' : 'rảnh'} · ${w.jobs} việc · heap ${mb(pl.memory.find((x) => x.id === w.id)?.usedHeap)}`).join('\n') : '  không có worker đang sống (được tạo khi có yêu cầu)')
          : '  —',
        'TRÌNH DUYỆT (máy này):',
        st
          ? `  terrain + props: ${st.mode}${st.fallbackReason ? ' (fallback: ' + st.fallbackReason + ')' : ''} · ${st.workersReady}/${st.workers} worker sẵn sàng\n  đang chạy ${st.inflight} · chờ ${st.queued} · xong ${st.completed} (props ${st.props}) · lỗi ${st.failures} · khởi động lại ${st.restarts} · dựng trên main thread ${st.mainBuilds}\n  thời gian worker ${st.workerMs.toFixed(0)} ms · dựng TB ${ms(t.tiles!.avgBuildMs)} · trễ patch gần nhất ${ms(t.tiles!.lastLatencyMs)}\n  cache: ${t.tiles!.cached} patch ẩn giữ lại (tỉ lệ cache hit: không đo)`
          : '  không có terrain streaming',
        '  planner: không dùng trên trang quan sát (host lập tuyến; trang offline ?PHASE_12A1R_REALISTIC_PLANET_DEMO dùng Web Worker)',
        '  bộ nhớ worker trình duyệt: trình duyệt không cung cấp số đo',
      ].join('\n');
      $('#clients').textContent = m.clients
        .map((c) => {
          const x = c.telemetry ?? {};
          return `${c.id === id ? '▶ ' : '  '}${c.id.slice(2, 10)} ${c.address} · ${c.quality} · ${c.rate}/s · ${(c.connectedMs / 1000).toFixed(0)} s${c.reconnect ? ' · nối lại' : ''}\n    FPS ${x.fps ?? '—'} · draws ${x.draws ?? '—'} · tick ${x.tick ?? '—'} · trễ ${x.lagMs ?? '—'} ms · RTT ${x.rttMs ?? '—'} ms · camera ${x.camera ?? '—'} ${x.follow ?? ''}\n    ${c.userAgent.slice(0, 70)}`;
        })
        .join('\n');
    } catch {
      /* the connection state above reports it */
    }
  };
  setInterval(report, 2000);
  setInterval(ping, 5000);
  await report();
  // Evidence and test hooks (presentation only).
  (window as unknown as { __lan: unknown }).__lan = {
    id,
    frame: () => client.current,
    telemetry: () => {
      const { tiles: _t, ...rest } = telemetry();
      void _t;
      return rest;
    },
    rejected: () => rejected,
    drop,
    state: () => state,
    view: (m: string) => {
      camera.value = m;
      screen.view(m);
    },
    target: (x: string) => {
      target.value = x;
    },
    follow: () => screen.follow(),
    position: () => screen.position(),
    vessels: () => screen.vessels(),
    stand: screen.stand,
    /** Terrain height (m) under a direction, for evidence camera placement. */
    height: (up: [number, number, number]) => authority(globe).relief.sample(up).height,
    /** The nearest point of a biome within `metres` of `near` (rings every 4 m; evidence camera only). */
    findBiome: (near: [number, number, number], biome: string, metres = 300) => {
      for (let d = 4; d <= metres; d += 4)
        for (let k = 0; k < 24; k++) {
          const a = (k * Math.PI) / 12;
          const f = globe.travel({ up: near, forward: globe.ground({ up: near, forward: [Math.cos(a), Math.sin(a), 0.3] }).forward }, d).up;
          if (globe.terrain(f).biome === biome) return f;
        }
      return null;
    },
  };
}
