import './planet.css';
import { SphericalWorld, faces } from './geometry';
import { period, publicView, initial, type View } from './simulation';
import { WorldRegionManager, PlanetStore, check } from './state';
import { RegionWorker } from './lane';
import { WorldClock } from './clock';
import { RegionLink } from './link';
import { signal } from '../peer/network';
import { id } from '../peer/wire';
import { render } from './render';
export async function planet() {
  const params = new URLSearchParams(location.search),
    role = params.get('planet'),
    host = role !== 'worker' && role !== 'viewer';
  const w = new SphericalWorld(
    Number(params.get('radius') ?? 32),
    Number(params.get('seed') ?? 73),
  );
  const title = host
    ? 'Coordinator'
    : role === 'worker'
      ? 'Region worker'
      : 'Read-only replica';
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  document.body.className = 'planet';
  document.documentElement.lang = 'en';
  document.body.innerHTML = `<article><section class="space"><canvas aria-label="Spherical planet"></canvas>
 <div class="top"><a href="./">← Origins</a><h1>Meridian</h1><small>07 / ${title}</small></div>
 <div class="bottom"><div id="position"></div><select aria-label="Track NPC" id="track"><option>Nova</option></select>
 <button>Follow</button><button>+</button><button>−</button></div></section>
 <section class="desk"><small>Planet laboratory</small><h2>World clock</h2>
 <div id="status">Loading workers…</div>
 ${host ? '<div><button>Run</button><button>Pause</button><button>Step</button><button>Spawn NPC</button></div><p>Nova walks a great circle in 120 ticks. Drag the globe to rotate.</p>' : ''}
 <pre id="regions"></pre>
 <div id="notice" role="status"></div>
 <details open><summary>Region F · WebRTC</summary>
 ${
   host
     ? `<p>Open another window as <a href="?planet=worker&radius=${w.radius}&seed=${w.seed}" target="_blank" rel="noopener">worker B</a> or <a href="?planet=viewer&radius=${w.radius}&seed=${w.seed}" target="_blank" rel="noopener">replica C</a>. Pair one at a time.</p>
 <select aria-label="Peer slot" id="slot"><option value="worker">Worker B</option><option value="viewer">Replica C</option></select><button>Create offer</button>`
     : role === 'worker'
       ? '<label><input id="consent" type="checkbox"> Accept region computation and private NPC state for this session</label>'
       : '<p>Receive public views of F only.</p>'
 }
 <p>Exchange invitations privately. They can contain network addresses.</p>
 <textarea id="receive" aria-label="Received invitation" placeholder="Paste ${host ? 'answer' : 'offer'} here"></textarea>
 <button>${host ? 'Finish pairing' : 'Answer'}</button><button>Disconnect</button>
 <div id="out" hidden><textarea readonly aria-label="Send invitation" id="send"></textarea><button>Copy</button></div>
 <pre id="links"></pre></details>
 ${host ? '<p>Pause before changing ownership. All regions share a tick barrier.</p><button>Assign F</button><button>Return F</button><button>Recover F</button><button>Snapshot</button><button>Restore</button>' : '<button>Request snapshot</button>'}
 ${host && local ? '<button>Simulate failure</button>' : ''}
 <button>Export report</button><pre id="events"></pre></section></article>`;
  const el = (k: string) => document.getElementById(k)!;
  const input = (k: string) => el(k) as HTMLTextAreaElement;
  const status = (v: string) => {
    el('notice').textContent = v;
  };
  const session = id(),
    coordinator = id();
  const lane = new RegionWorker();
  await lane.init(
    await (await fetch(import.meta.env.BASE_URL + 'models/q1.json')).text(),
  );
  const probe = performance.now();
  await lane.run([{ r: initial(w, 'F', coordinator), border: [] }]);
  const trial = Math.max(0.01, performance.now() - probe);
  const store = new PlanetStore('world-' + session);
  const world = new WorldRegionManager(session, coordinator, store, w);
  const clock = new WorldClock(world, lane, status);
  let client: RegionLink | undefined,
    views: View[] = [],
    focus = 'Nova',
    saved = false,
    rate = 0,
    lastBytes = 0,
    lastTime = performance.now();
  const track = el('track') as HTMLSelectElement;
  track.onchange = () => (focus = track.value);
  const screen = render(
    document.querySelector('canvas')!,
    w,
    () => views,
    () => focus,
  );
  const roleSlot = () =>
    host
      ? ((el('slot') as HTMLSelectElement).value as 'worker' | 'viewer')
      : (role as 'worker' | 'viewer');
  const link = () => (host ? clock.links.get(roleSlot()) : client);
  function show() {
    const p = world.state;
    const remote = client?.owned ?? client?.replica.view;
    views = host ? p.regions.map(publicView) : remote ? [remote] : [];
    const all = views.flatMap((v) => v.actors);
    for (const a of all)
      if (![...track.options].some((o) => o.value === a.id))
        track.add(new Option(a.id));
    const a = all.find((a) => a.id === focus);
    if (a) {
      const c = w.coords(w.surface(a.up)),
        r = views.find((v) => v.actors.includes(a))!;
      const laps = Math.floor(a.distance / (2 * Math.PI * w.radius) + 1e-10);
      el('position').textContent =
        focus +
        ' · ' +
        c.latitude.toFixed(2) +
        '° / ' +
        c.longitude.toFixed(2) +
        '° · ' +
        a.distance.toFixed(2) +
        ' m' +
        (focus === 'Nova' || focus.startsWith('Scout')
          ? ' · circuits ' + laps
          : '') +
        ' · ' +
        r.id +
        ' / ' +
        r.owner.slice(0, 6);
    } else el('position').textContent = 'Waiting for selected NPC in F';
    const tick = views[0]?.tick ?? 0;
    el('status').textContent =
      (host
        ? clock.health
        : client?.ready
          ? client.owned
            ? 'LEASED'
            : 'REPLICA'
          : 'FROZEN') +
      ' · tick ' +
      tick +
      ' · ' +
      screen.fps() +
      ' fps';
    el('regions').textContent =
      views.length +
      ' regions • ' +
      (host ? session : (client?.worldId ?? '—')) +
      '\nRegion    Owner       Epoch   Tick\n' +
      views
        .map(
          (r) =>
            r.id +
            '         ' +
            r.owner.slice(0, 8) +
            '    ' +
            r.epoch +
            '       ' +
            r.tick,
        )
        .join('\n');
    const connections = host
      ? [...clock.links.values()]
      : client
        ? [client]
        : [];
    const bytes = connections.reduce(
      (n, l) => n + l.net.sent + l.net.received,
      0,
    );
    const now = performance.now();
    if (now - lastTime >= 1000) {
      rate = Math.max(
        0,
        Math.round(((bytes - lastBytes) * 1000) / (now - lastTime)),
      );
      lastBytes = bytes;
      lastTime = now;
    }
    el('links').textContent =
      connections
        .map(
          (l) =>
            l.slot +
            ' ' +
            (l.ready
              ? host && tick - l.ack > 8
                ? 'DEGRADED'
                : 'ready'
              : l.net.state) +
            ' ' +
            l.peer.slice(0, 6) +
            (host
              ? ' • lag ' +
                Math.max(0, tick - l.ack) +
                ' • snapshot ' +
                l.snapshot +
                ' • ' +
                l.delay.toFixed(1) +
                ' ms • sync ' +
                l.snapshotMs.toFixed(1) +
                ' ms'
              : '') +
            (l.net.state === 'signaling'
              ? ' • ' + l.net.remainingSeconds + 's'
              : ''),
        )
        .join('\n') +
      '\n' +
      rate +
      ' B/s • ' +
      bytes +
      ' B total';
    el('events').textContent =
      'Session ' +
      (host ? session : (client?.net.wire.session ?? '—')) +
      (host
        ? '\nCommitted ' +
          world.tick +
          ' • revision ' +
          p.revision +
          ' • pending ' +
          clock.pending.length +
          '\nSnapshot ' +
          (saved ? 'saved' : 'automatic journal') +
          ' • step ' +
          clock.lastDuration.toFixed(1) +
          ' ms\nRecovery ' +
          clock.recoveryMs.toFixed(1) +
          ' ms • handoff ' +
          clock.handoffMs.toFixed(1) +
          ' ms\nCrossing tick ' +
          clock.transferMs.toFixed(1) +
          ' ms\n' +
          p.events
            .slice(-6)
            .reverse()
            .map((e) => e.event + ' ' + e.from + ' → ' + e.to)
            .join('\n')
        : '');
  }
  show();
  const snapshot = new PlanetStore('manual');
  async function action(label: string) {
    const slot = roleSlot(),
      l = link();
    if (label === 'Create offer' || label === 'Answer') {
      check(!l || l.net.state === 'closed');
      if (!host && slot === 'worker')
        check((el('consent') as HTMLInputElement).checked);
      input('send').value = '';
      el('out').hidden = true;
      const text = input('receive').value;
      const next = new RegionLink(
        host,
        slot,
        host ? id() : signal(text, 'offer').session,
        session,
        lane,
        () => clock.f,
        status,
        (x) => {
          if (host) clock.lost(x);
          else if (el('consent'))
            (el('consent') as HTMLInputElement).checked = false;
        },
        trial,
      );
      if (host) clock.links.set(slot, next);
      else client = next;
      try {
        if (!host) await next.net.accept(text);
        input('send').value = await next.net.describe();
        input('receive').value = '';
        el('out').hidden = false;
        status(
          host
            ? 'Offer ready • send to ' + slot
            : 'Answer ready • send back now',
        );
      } catch (e) {
        next.net.close('Pairing failed');
        throw e;
      }
    } else if (label === 'Finish pairing') {
      check(host && l);
      await l.net.accept(input('receive').value);
      input('receive').value = '';
      el('out').hidden = true;
    } else if (label === 'Copy') {
      try {
        await navigator.clipboard.writeText(input('send').value);
      } catch {
        input('send').select();
      }
    } else if (
      label === 'Disconnect' ||
      (label === 'Simulate failure' && local)
    ) {
      const lost = label === 'Disconnect' ? l : clock.remote;
      lost?.net.close();
      el('out').hidden = true;
      input('send').value = '';
      input('receive').value = '';
    } else if (label === 'Request snapshot') await client?.resync();
    else if (label === 'Follow') screen.follow();
    else if (label === '+' || label === '−')
      screen.scale(label === '+' ? 0.82 : 1.22);
    else if (label === 'Export report') {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(
        new Blob([
          ['status', 'regions', 'links', 'events']
            .map((k) => el(k).textContent)
            .join('\n'),
        ]),
      );
      a.download = 'planet.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } else {
      check(host);
      if (label === 'Pause') {
        if (clock.health === 'ACTIVE') clock.health = 'PAUSED';
        return;
      }
      if (label === 'Recover F') {
        await clock.recover();
        return;
      }
      if (label === 'Snapshot') {
        const start = performance.now();
        const record = await store.load();
        await snapshot.save(record);
        saved = true;
        status(
          'Saved ' +
            record.data.length +
            ' bytes in ' +
            (performance.now() - start).toFixed(1) +
            ' ms',
        );
        await clock.publish(true);
        return;
      }
      check(!clock.busy && clock.health === 'PAUSED');
      if (label === 'Run') clock.health = 'ACTIVE';
      if (label === 'Step') await clock.step();
      if (label === 'Spawn NPC') await clock.exclusive(() => world.spawn());
      if (label === 'Assign F' || label === 'Return F')
        await clock.assign(label === 'Assign F');
      if (label === 'Restore') {
        check(!clock.links.size && world.tick === 0);
        await clock.exclusive(() => world.restoreAsNew(snapshot));
        status('Restored as a new session');
      }
    }
    show();
  }
  const fail = (e: unknown) =>
    status(
      e instanceof SyntaxError
        ? 'Invalid JSON'
        : e instanceof DOMException
          ? 'Browser operation failed • check storage and permissions'
          : String(e).slice(0, 120),
    );
  document
    .querySelectorAll('button')
    .forEach((b) => (b.onclick = () => void action(b.innerText).catch(fail)));
  if (el('consent'))
    el('consent').onchange = () => {
      if (!(el('consent') as HTMLInputElement).checked)
        client?.net.close('Consent revoked');
    };
  if (el('slot'))
    el('slot').onchange = () => {
      input('receive').value = '';
      input('send').value = '';
      el('out').hidden = true;
    };
  const refresh = setInterval(show, 200);
  let timer = 0;
  async function run() {
    const start = performance.now();
    if (host && clock.health === 'ACTIVE' && !clock.busy)
      try {
        await clock.step();
        show();
      } catch (e) {
        fail(e);
      }
    timer = window.setTimeout(
      run,
      Math.max(5, 150 - performance.now() + start),
    );
  }
  if (host) {
    await world.transact(() => {});
    void run();
  }
  window.addEventListener('pagehide', () => {
    clearInterval(refresh);
    clearTimeout(timer);
    client?.net.close();
    clock.links.forEach((l) => l.net.close());
    lane.close();
    if (host) void store.remove().catch(() => {});
  });
}
