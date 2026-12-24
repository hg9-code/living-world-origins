// `?p2p`: the browser P2P world (Phase 12A.3-H1-P2P), served by GitHub Pages
// or any static host. One page per peer: found a world, join one by invite
// (as standby replica, observer or training worker), or resume a world kept
// in this browser. The authoritative simulation runs in a worker; the 3D
// view only renders committed frames and never feeds back into the world.
import { HabitatGlobe } from '../biosphere/globe';
import { loadLibrary } from '../biosphere/library';
import '../planet/planet.css';
import { render } from '../planet/render';
import { iceConfig } from '../planet/service';
import { idOf, newIdentity, type Identity } from './identity';
import { WorldNode } from './node';
import { inviteCode, parseInvite, relayUrl } from './signaling';
import { SimClient } from './sim-client';
import { IdbStorage, MemoryStorage, readBackup, type WorldStorage } from './store';
import { wants, type Want } from './protocol';
import { approve, candidates, enableTrainingRequests, requestTraining, startTrainer } from './train';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const short = (id: string | null | undefined) => (id ? id.slice(0, 8) : '—');
const worldsAvailable = ['natural9', 'natural11', 'natural10', 'natural8', 'natural7', 'natural5', 'natural', 'legacy'];

/** Exactly one tab per browser profile holds the persistent identity (Web Locks). */
async function holdIdentityLock() {
  if (!navigator.locks) return true;
  return new Promise<boolean>((ok) => {
    void navigator.locks.request('origins-p2p-identity', { ifAvailable: true }, (lock) => {
      if (!lock) {
        ok(false);
        return;
      }
      ok(true);
      return new Promise(() => {}); // held for the life of the tab
    });
  });
}
async function identityFor(storage: WorldStorage, persistent: boolean): Promise<Identity> {
  if (persistent) {
    const s = await storage.identity().catch(() => undefined);
    if (s) return { ...s, id: await idOf(s.spki), persistent: true };
  }
  const i = await newIdentity(persistent);
  if (persistent) await storage.saveIdentity({ publicKey: i.publicKey, privateKey: i.privateKey, spki: i.spki });
  return i;
}

export async function openWorld() {
  const q = new URLSearchParams(location.search);
  document.body.className = 'planet lan p2p';
  document.body.innerHTML = `<style>.p2p .desk table{width:100%;table-layout:fixed;font-size:12px;border-collapse:collapse}.p2p .desk td,.p2p .desk th{overflow-wrap:anywhere;padding:2px 4px;vertical-align:top;text-align:left}.p2p .desk pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:40vh;overflow:auto;font-size:11px}.p2p .desk code{overflow-wrap:anywhere}.p2p .desk fieldset{margin:6px 0}</style><article><section class="space"><canvas aria-label="Hành tinh 3D (thế giới P2P)"></canvas>
  <div class="top"><small>P2P · Thế giới chung qua trình duyệt</small></div></section>
  <section class="desk"><a href="./">← Origins</a><h1>Thế giới P2P</h1>
  <p id="notice" role="status">Đang khởi động…</p>
  <div id="status"></div>
  <p><label>Góc nhìn <select id="camera"><option value="planet">Hành tinh</option><option value="region">Khu vực</option><option value="follow">Theo dõi</option><option value="first">Góc mắt</option><option value="free">Tự do</option><option value="ground">Mặt đất</option></select></label>
  <label>Đối tượng <select id="target"></select></label></p>
  <details id="world-panel" open><summary>Thế giới</summary>
    <div id="known"></div>
    <fieldset><legend>Tạo thế giới mới (máy này làm primary host)</legend>
      <label>Luật <select id="rules">${worldsAvailable.map((w) => `<option>${w}</option>`).join('')}</select></label>
      <label>Bán kính <select id="radius"><option>128</option><option>32</option></select></label>
      <label>Seed <input id="seed" type="number" value="73" min="0" max="999999"></label>
      <button id="create">Tạo</button></fieldset>
    <fieldset><legend>Tham gia bằng mã mời</legend>
      <input id="invite" placeholder="origins-p2p:1:…" size="60" autocomplete="off">
      <label>Vai trò <select id="want">${wants.map((w) => `<option value="${w}">${{ voter: 'standby replica', observer: 'observer', trainer: 'training worker' }[w]}</option>`).join('')}</select></label>
      <button id="join">Tham gia</button></fieldset>
    <p id="invite-out"></p>
  </details>
  <details id="host-panel" open><summary>Primary host và replica</summary><div id="hosts"></div></details>
  <details id="train-panel"><summary>Training worker (ứng viên policy)</summary><div id="candidates"></div>
    <p><small>Training chạy cô lập trên peer training worker; kết quả chỉ là ứng viên cần duyệt, không ghi vào thế giới đang chạy.</small></p></details>
  <details id="net-panel"><summary>Mạng (signaling, STUN/TURN)</summary>
    <label>Relay signaling <input id="relay" size="34" placeholder="https://relay.example (để trống: ghép tay)"></label>
    <label>ICE JSON <textarea id="ice" rows="3" cols="40" placeholder='{"servers":[{"urls":"stun:stun.example.org:3478"}]}'></textarea></label>
    <button id="net-save">Áp dụng</button>
    <p><small>Signaling chỉ dùng để ghép nối; không giữ thế giới. TURN credential chỉ giữ trong bộ nhớ trang.</small></p>
    <fieldset><legend>Ghép tay (không relay)</legend>
      <button id="m-offer">Tạo offer</button> <textarea id="m-text" rows="3" cols="40"></textarea>
      <button id="m-answer">Trả lời offer</button> <button id="m-accept">Nhận answer</button></fieldset>
  </details>
  <details id="ckpt-panel"><summary>Checkpoint và lưu trữ</summary><pre id="storage"></pre>
    <button id="export">Xuất bản sao lưu</button> <label>Nhập bản sao lưu (tạo thế giới mới) <input id="import" type="file" accept=".json"></label></details>
  <details id="diag-panel"><summary>Chẩn đoán (worker, mạng, consensus)</summary><pre id="diag"></pre></details>
  <details id="log-panel"><summary>Nhật ký</summary><pre id="log"></pre></details>
  </section></article>`;
  const $ = <E extends Element = HTMLElement>(s: string) => document.querySelector<E>(s)!;
  const notice = $('#notice');
  const say = (s: string) => (notice.textContent = s);

  // Storage: IndexedDB, or a non-durable fallback (observer only).
  let storage: WorldStorage;
  let storageNote = '';
  try {
    if (q.get('storage') === 'memory') throw Error('IndexedDB disabled for this page (storage=memory)');
    storage = await IdbStorage.open();
  } catch (e) {
    storage = new MemoryStorage();
    storageNote = 'IndexedDB unavailable (' + String((e as Error).message) + '): this page can only observe.';
  }
  const lock = await holdIdentityLock();
  // A second tab must never write this browser's checkpoints: it observes
  // with a temporary identity and memory storage.
  if (!lock) storage = new MemoryStorage();
  const me = await identityFor(storage, lock && storage.durable);
  if (!lock) storageNote += ' Another tab of this browser holds the world identity: this tab is an observer with a temporary identity.';
  const persisted = await storage.requestPersist();

  say('Đang tải engine mô phỏng (worker)…');
  const sim = new SimClient();
  await sim.call({ op: 'init', q1: await (await fetch(import.meta.env.BASE_URL + 'models/q1.json')).text() }, 120000);

  const defaultRelay = ['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://127.0.0.1:8787' : '';
  const savedRelay = q.get('relay') ?? localStorage.getItem('origins-p2p-relay') ?? defaultRelay;
  let relay: string | null = null;
  try {
    relay = savedRelay ? relayUrl(savedRelay) : null;
  } catch {
    relay = null;
  }
  const savedIce = localStorage.getItem('origins-p2p-ice') ?? '';
  let ice: RTCConfiguration = { iceServers: [] };
  try {
    ice = iceConfig(savedIce);
  } catch {
    /* default: no STUN/TURN (same host or LAN only) */
  }
  $<HTMLInputElement>('#relay').value = relay ?? '';
  $<HTMLTextAreaElement>('#ice').value = savedIce;
  const node = new WorldNode(me, storage, sim, ice, relay);
  node.render = q.get('render') !== '0';
  (globalThis as { __p2p?: WorldNode }).__p2p = node;
  if (storageNote) node.note(storageNote);
  node.note(`peer ${short(me.id)} · storage ${storage.kind}${persisted === true ? ' (persistent)' : persisted === false ? ' (may be evicted)' : ''}`);

  $('#net-save').onclick = () => {
    try {
      const r = $<HTMLInputElement>('#relay').value.trim();
      node.relay = r ? relayUrl(r) : null;
      localStorage.setItem('origins-p2p-relay', node.relay ?? '');
      const iceText = $<HTMLTextAreaElement>('#ice').value;
      node.ice = iceConfig(iceText);
      // TURN credentials are not persisted.
      if (!/credential/.test(iceText)) localStorage.setItem('origins-p2p-ice', iceText);
      say('Đã áp dụng cấu hình mạng (cho các kết nối mới).');
    } catch (e) {
      say('Cấu hình mạng không hợp lệ: ' + String((e as Error).message));
    }
  };

  // Known worlds (resume after a browser restart).
  const known = await storage.worlds().catch(() => []);
  $('#known').innerHTML = known.length
    ? '<p>Thế giới trong trình duyệt này:</p>' +
      known.map((w) => `<button data-resume="${esc(w.world)}">Tiếp tục ${esc(w.world.slice(0, 8))} · ${esc(w.model)} R${w.radius} · tick ${w.durable?.committed.tick ?? '—'}${w.durable ? ' · replica' : ' · observer'}</button>`).join(' ')
    : '';
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-resume]'))
    b.onclick = () => void act(async () => {
      await node.resume(b.dataset.resume!);
      afterStart();
    });

  async function act(f: () => Promise<void>) {
    try {
      await f();
    } catch (e) {
      say('Lỗi: ' + String((e as Error).message));
      node.note('error: ' + String((e as Error).message));
    }
  }
  function afterStart() {
    $<HTMLDetailsElement>('#world-panel').open = false;
    if (node.rec) $('#invite-out').innerHTML = `Mã mời (chia sẻ riêng tư): <code id="invite-code">${esc(inviteCode({ world: node.rec.world, secret: node.rec.invite }))}</code>`;
    if (node.want === 'trainer') startTrainer(node);
    else enableTrainingRequests(node);
  }
  $('#create').onclick = () =>
    void act(async () => {
      say('Đang tạo thế giới (sinh địa hình, nơi ở, NPC)…');
      await node.create($<HTMLSelectElement>('#rules').value, Number($<HTMLSelectElement>('#radius').value), Number($<HTMLInputElement>('#seed').value));
      afterStart();
    });
  $('#join').onclick = () =>
    void act(async () => {
      await node.join(parseInvite($<HTMLInputElement>('#invite').value), $<HTMLSelectElement>('#want').value as Want);
      afterStart();
    });
  // Manual pairing.
  let manual: Awaited<ReturnType<WorldNode['manualOffer']>> | null = null;
  $('#m-offer').onclick = () => void act(async () => {
    if (!node.rec) throw Error('Tạo hoặc tham gia thế giới trước');
    manual = await node.manualOffer();
    $<HTMLTextAreaElement>('#m-text').value = manual.offer;
  });
  $('#m-answer').onclick = () => void act(async () => {
    if (!node.rec) throw Error('Tham gia thế giới trước (mã mời)');
    $<HTMLTextAreaElement>('#m-text').value = await node.manualAnswer($<HTMLTextAreaElement>('#m-text').value);
  });
  $('#m-accept').onclick = () => void act(async () => {
    if (!manual) throw Error('Tạo offer trước');
    await manual.link.accept($<HTMLTextAreaElement>('#m-text').value);
  });
  $('#export').onclick = () => void act(async () => {
    const text = await node.exportBackup();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = `origins-p2p-${node.rec!.world.slice(0, 8)}-tick${node.rec!.durable!.committed.tick}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $<HTMLInputElement>('#import').onchange = (e) => void act(async () => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    const b = await readBackup(await f.text());
    await node.importBackup(b);
    afterStart();
  });

  // Auto-start from the URL (invite links are never generated by the app).
  if (q.get('resume')) await act(async () => {
    await node.resume(q.get('resume')!);
    afterStart();
  });

  // Rendering (presentation only).
  let screenStart: Promise<void> | undefined;
  let screen: ReturnType<typeof render> | undefined;
  let target = '';
  const frameTimes: number[] = [];
  let last = performance.now();
  const loop = (t: number) => {
    frameTimes.push(t - last);
    if (frameTimes.length > 240) frameTimes.shift();
    last = t;
    const avg = frameTimes.reduce((a, b) => a + b, 0) / Math.max(1, frameTimes.length);
    node.fps = avg > 0 ? 1000 / avg : 0;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  async function startScreen() {
    const library = await loadLibrary().catch((e) => {
      node.note('GLB library failed: ' + String(e.message));
      return undefined;
    });
    const f = node.frame;
    if (!f || !node.render) return;
    screen = render($<HTMLCanvasElement>('canvas'), new HabitatGlobe(f.radius, f.seed, f.world), () => node.frame!.regions, () => target, true, true, library);
    screen.view('planet');
    $<HTMLSelectElement>('#camera').onchange = (e) => {
      const m = (e.target as HTMLSelectElement).value;
      screen!.view(m);
      if (m === 'follow') screen!.follow();
    };
  }
  // NPCs and wildlife of the committed frame (presentation only).
  const fillTargets = () => {
    const f = node.frame;
    const sel = $<HTMLSelectElement>('#target');
    if (!f) return;
    const npcs = f.regions.flatMap((r) => r.actors.map((a) => a.id));
    const wild = f.regions.flatMap((r) => ((r as { wildlife?: { id: string }[] }).wildlife ?? []).map((w) => w.id));
    const key = npcs.join() + '|' + wild.join();
    if (sel.dataset.key === key) return;
    const keep = sel.value;
    sel.innerHTML = `<optgroup label="NPC">${npcs.map((x) => `<option>${esc(x)}</option>`).join('')}</optgroup><optgroup label="Động vật">${wild.map((x) => `<option>${esc(x)}</option>`).join('')}</optgroup>`;
    sel.dataset.key = key;
    sel.value = keep || npcs[0] || '';
    target = sel.value;
    sel.onchange = () => (target = sel.value);
  };
  (globalThis as { __p2pScreen?: () => typeof screen }).__p2pScreen = () => screen;

  const table = (rows: string[][]) => `<table>${rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td>${c}</td>` : `<th>${c}</th>`)).join('')}</tr>`).join('')}</table>`;
  const draw = () => {
    if (node.frame && node.render) {
      screenStart ??= startScreen().catch((error: unknown) => {
        node.note('Renderer unavailable: ' + String(error));
      });
    }
    fillTargets();
    const d = node.diagnostics();
    const c = node.consensus;
    const s = node.status();
    if (node.rec) say(`${s.role} · ${node.health} · tick ${s.tick} · term ${s.term} · primary ${short(node.leader)}${s.paused ? ' · tạm dừng' : ''}`);
    $('#status').innerHTML = `<p>Peer <code>${short(me.id)}</code> · ${s.role} · ${esc(node.health)}<br>Tick ${s.tick} · seq ${s.seq} · term (authority epoch) ${s.term} · ${s.tps} tick/s · FPS ${Math.round(node.fps)}${node.frame ? ' · frame tick ' + node.frame.regions[0].tick : ''}</p>`;
    const roster = c?.roster ?? [];
    const rows: string[][] = [['Peer', 'Vai trò', 'Tick', 'Term', 'Health', 'Mạng', 'RTT', '']];
    const ids = new Set([me.id, ...roster, ...node.peers.keys(), ...node.links.keys()]);
    for (const id of ids) {
      const p = id === me.id ? { ...s, route: 'local', rtt: 0 } : node.peers.get(id);
      const linked = id === me.id || node.links.has(id);
      const voter = roster.includes(id);
      const actions: string[] = [];
      if (c?.role === 'LEADER' && voter && id !== me.id) actions.push(`<button data-transfer="${id}">Chuyển primary</button>`, `<button data-remove="${id}">Bỏ khỏi roster</button>`);
      if (c?.role === 'LEADER' && node.admitQueue.has(id)) actions.push(`<button data-admit="${id}">Nhận làm replica</button>`);
      if (c?.role === 'LEADER' && node.links.get(id)?.remoteWant === 'trainer') actions.push(`<button data-train="${id}">Yêu cầu train 32 episode</button>`);
      rows.push([
        `<code>${short(id)}</code>${id === me.id ? ' (máy này)' : ''}${voter ? ' ★' : ''}`,
        esc(p?.role ?? (voter ? 'voter' : '?')),
        String(p?.tick ?? '—'),
        String(p?.term ?? '—'),
        esc(p?.health ?? (linked ? '' : 'không kết nối')),
        esc(linked ? (p as { route?: string })?.route ?? '' : 'offline'),
        p && 'rtt' in p ? p.rtt + ' ms' : '—',
        actions.join(' '),
      ]);
    }
    $('#hosts').innerHTML =
      table(rows) +
      (c?.role === 'LEADER'
        ? `<p><label><input type="checkbox" id="auto-admit"${node.autoAdmit ? ' checked' : ''}> Tự nhận replica mới</label> <button id="pause">${c.d.paused ? 'Tiếp tục' : 'Tạm dừng'} thế giới</button> <button id="stop">Dừng host (chuyển giao an toàn)</button></p>`
        : c
          ? `<p><button id="stop">Rời mạng an toàn</button></p>`
          : '') +
      `<p><small>★ voter (roster). Quorum cần ${roster.length ? Math.floor(roster.length / 2) + 1 : '—'}/${roster.length || '—'} voter. Không đủ quorum thì thế giới tạm dừng, không tách nhánh.</small></p>`;
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-transfer]')) b.onclick = () => void act(() => node.transfer(b.dataset.transfer!));
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-remove]')) b.onclick = () => void act(() => node.removeVoter(b.dataset.remove!));
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-admit]')) b.onclick = () => void act(() => node.admit(b.dataset.admit!));
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-train]')) b.onclick = () => void act(async () => void requestTraining(node, b.dataset.train!, 32));
    $('#candidates').innerHTML = candidates.length
      ? table([['Job', 'Từ', 'Hash', 'Kiểm tra', 'Đánh giá', ''], ...candidates.map((x) => [short(x.job), short(x.from), `<code>${x.hash.slice(0, 12)}</code>`, esc(x.checked), esc(JSON.stringify(x.review)).slice(0, 160), x.approved ? 'đã duyệt (không triển khai vào thế giới)' : `<button data-approve="${x.job}">Duyệt</button>`])])
      : '<small>Chưa có ứng viên policy.</small>';
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-approve]')) b.onclick = () => void act(async () => void approve(b.dataset.approve!));
    const aa = document.querySelector<HTMLInputElement>('#auto-admit');
    if (aa) aa.onchange = () => (node.autoAdmit = aa.checked);
    const pause = document.querySelector<HTMLButtonElement>('#pause');
    if (pause) pause.onclick = () => void act(() => node.setPaused(!c!.d.paused));
    const stop = document.querySelector<HTMLButtonElement>('#stop');
    if (stop) stop.onclick = () => void act(() => node.shutdown('graceful stop'));
    $('#storage').textContent = JSON.stringify({ ...d.storage, persisted, committed: d.committed, accepted: d.accepted }, null, 1);
    $('#diag').textContent = JSON.stringify({ ...d, committed: undefined, accepted: undefined, render: screen ? { fps: screen.fps(), triangles: screen.triangles(), memory: screen.memory() } : null }, null, 1);
    $('#log').textContent = node.log.map((l) => new Date(l.t).toLocaleTimeString() + '  ' + l.s).join('\n');
  };
  node.subscribe(() => {
    if (!drawQueued) {
      drawQueued = true;
      setTimeout(() => {
        drawQueued = false;
        draw();
      }, 250);
    }
  });
  let drawQueued = false;
  void storage.estimate().then((e) => node.note(`storage quota ${e.quota ? (e.quota / 1048576).toFixed(0) + ' MB' : '?'}, used ${e.usage ? (e.usage / 1048576).toFixed(1) + ' MB' : '?'}`));
  addEventListener('pagehide', () => void node.shutdown('page closed'));
  say(storageNote || 'Sẵn sàng: tạo thế giới, tham gia bằng mã mời, hoặc tiếp tục một thế giới đã lưu.');
  draw();
}
