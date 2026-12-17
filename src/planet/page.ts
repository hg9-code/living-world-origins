import {
  controls,
  inspect,
  recoverManual,
  experiment,
} from '../cognition/demo';
import { upgradeMinds, RegionSnapshotManager } from './state';
import { iceConfig, CoordinatorElectionManager, post } from './service';
import { modes, WorkerResultVerificationManager } from './verification';
import './planet.css';
import { SphericalWorld, faces } from './geometry';
import { publicView, initial, type View } from './simulation';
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
  const cognitive = host && params.has('COGNITIVE_LEARNING_DEMO');
  const mobile = params.has('lite') || matchMedia('(max-width: 700px)').matches;
  const w = new SphericalWorld(
    Number(params.get('radius') ?? 32),
    Number(params.get('seed') ?? 73),
  );
  const face =
    faces.find((x) => x === params.get('face')) ?? (cognitive ? 'E' : 'F');
  const mode =
    modes.find((x) => x === params.get('verify')) ?? 'REMOTE_VALIDATED';
  const base = params.get('service') ?? 'http://127.0.0.1:8787';
  const title = host
    ? 'Coordinator'
    : role === 'worker'
      ? 'Region worker'
      : 'Read-only replica';
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  document.body.className = 'planet';
  document.documentElement.lang = 'en';
  document.body.innerHTML = `<article><section class="space"><canvas aria-label="Spherical planet"></canvas>
 <div class="top"><a href="./">← Origins</a><h1>Meridian</h1><small>${cognitive ? '09' : '08'} / ${title}</small></div>
 <div class="bottom"><div id="position"></div><select aria-label="Track NPC" id="track"><option>Nova</option></select>
 <button>Follow</button><button>+</button><button>−</button></div></section>
 <section class="desk"><small>Planet laboratory</small><h2>World clock</h2>
 <div id="status">Loading workers…</div>
 ${host ? '<div><button>Run</button><button>Pause</button><button>Step</button><button>Spawn NPC</button><button>Survey</button></div><p>Nova walks a great circle in 120 ticks. Drag the globe to rotate.</p>' : ''}
 ${cognitive ? controls : ''}
 <pre id="regions"></pre>
 <div id="notice" role="status"></div>
 <details><summary>New session settings</summary>
 <p>Changing settings reloads this page. Save a snapshot first.</p>
 <label>Detail <select id="quality"></select></label>
 ${host ? '<label>Delegate <select id="face"></select></label><label>Verification <select id="verify"></select></label>' : ''}
 <button>Start new session</button></details>
 <pre id="diagnostics"></pre>
 <details open><summary>Region ${host ? face : 'link'} · WebRTC</summary>
 <details><summary>Optional network settings</summary><label>ICE JSON <input type="password" id="ice" autocomplete="off"></label>
 <p id="endpoint"></p><label>Pairing code <input id="room" autocomplete="off"></label><button>Pair by code</button></details>
 ${
   host
     ? `<p>Open another window as <a href="?planet=worker&radius=${w.radius}&seed=${w.seed}" target="_blank" rel="noopener">worker B</a> or <a href="?planet=viewer&radius=${w.radius}&seed=${w.seed}" target="_blank" rel="noopener">replica C</a>. Pair one at a time.</p>
 <select aria-label="Peer slot" id="slot"><option value="worker">Worker B</option><option value="viewer">Replica C</option></select><button>Create offer</button>`
     : role === 'worker'
       ? '<label><input id="consent" type="checkbox"> Accept region computation and private NPC state for this session</label>'
       : '<p>Receive public views of the selected face only.</p>'
 }
 <p>Exchange invitations privately. They can contain network addresses.</p>
 <textarea id="receive" aria-label="Received invitation" placeholder="Paste ${host ? 'answer' : 'offer'} here"></textarea>
 <button>${host ? 'Finish pairing' : 'Answer'}</button><button>Disconnect</button>
 <div id="out" hidden><textarea readonly aria-label="Send invitation" id="send"></textarea><button>Copy</button></div>
 <pre id="links"></pre></details>
 ${host ? `<p>Pause before changing ownership. All regions share a tick barrier.</p><button>Assign ${face}</button><button>Return ${face}</button><button>Recover ${face}</button><button>Snapshot</button><button>Restore</button>` : '<button>Request snapshot</button>'}
 ${host && local ? '<button>Simulate failure</button>' : ''}
 <button>Export report</button><pre id="events"></pre></section></article>`;
  const el = (k: string) => document.getElementById(k)!;
  const input = (k: string) => el(k) as HTMLTextAreaElement;
  const status = (v: string) => {
    el('notice').textContent = v;
  };
  const settings = {
    face: faces,
    verify: modes,
    quality: [
      'AUTO',
      'LOW_MOBILE',
      'MID_MOBILE',
      'DESKTOP_INTEGRATED',
      'DESKTOP_HIGH',
    ],
  };
  for (const [name, values] of Object.entries(settings)) {
    const menu = el(name) as HTMLSelectElement | null;
    if (!menu) continue;
    for (const value of values) menu.add(new Option(value));
    menu.value =
      name === 'verify'
        ? mode
        : name === 'face'
          ? face
          : (params.get(name) ?? 'AUTO');
  }
  if (!window.isSecureContext || !window.Worker || !window.indexedDB)
    throw Error('Requires secure context, Workers and IndexedDB');
  if (!window.RTCPeerConnection) {
    status('WebRTC unavailable. Local simulation only.');
  }
  const session = id(),
    coordinator = id();
  const lane = new RegionWorker();
  const modelText = await (
    await fetch(import.meta.env.BASE_URL + 'models/q1.json')
  ).text();
  await lane.init(modelText);
  const probe = performance.now();
  await lane.run([{ r: initial(w, face, coordinator), border: [] }]);
  const trial = Math.max(0.01, performance.now() - probe);
  const store = new PlanetStore('world-' + session);
  el('endpoint').textContent = 'Optional server ' + base;
  let election: CoordinatorElectionManager | undefined;
  if (host && params.has('vote')) {
    const key = prompt(
      'Trusted voting service ' +
        base +
        ' will store private world snapshots. Enter your voter key to consent.',
    );
    check(key);
    election = new CoordinatorElectionManager(base, key, () => {
      world.invalidate();
      clock.health = 'PAUSED';
      clock.links.forEach((l) => l.net.close());
      clock.links.clear();
      clock.health = 'PAUSED';
    });
  }
  const journal = election ?? store;
  const world = new WorldRegionManager(session, coordinator, journal, w, face);
  const clock = new WorldClock(world, lane, status);
  clock.verification = new WorkerResultVerificationManager(mode);
  let scheduled = Number(params.get('assignAt') ?? -1);
  let client: RegionLink | undefined,
    views: View[] = [],
    focus = cognitive ? 'Fern-E' : 'Nova',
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
    if (cognitive) {
      track.value = focus;
      inspect(
        p.regions.flatMap((x) => x.actors).find((x) => x.id === focus),
        world.tick,
      );
    }
    const a = all.find((a) => a.id === focus);
    const scout = host
      ? p.regions.flatMap((x) => x.actors).find((x) => x.id === focus)?.trail
      : undefined;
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
        (focus === 'Nova' || (host && !scout && focus.startsWith('Scout'))
          ? ' · circuits ' + laps
          : '') +
        ' · ' +
        r.id +
        ' / ' +
        r.owner.slice(0, 6);
    } else
      el('position').textContent = 'Waiting for selected NPC in this region';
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
      (host ? world.session : (client?.worldId ?? '—')) +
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
            ' · ' +
            l.net.route +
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
    el('diagnostics').textContent =
      'R ' +
      w.radius +
      ' m · seed ' +
      w.seed +
      ' · ' +
      (host
        ? (election?.status ??
          'Single coordinator ' + coordinator.slice(0, 6) + ' · term 1 · 1/1')
        : 'Remote') +
      '\n' +
      mode +
      ' · replay ' +
      clock.verification.replays +
      '/' +
      clock.verification.checked +
      ' · rejected ' +
      clock.verification.failures +
      '\nWorker ' +
      clock.workerMs.toFixed(2) +
      ' ms · barrier ' +
      clock.lastDuration.toFixed(2) +
      ' ms · ' +
      (scout
        ? (scout.returning ? 'Retracing' : 'Surveying') +
          ' · ' +
          scout.points.length +
          ' waypoints'
        : a?.id.startsWith('Fern')
          ? 'Q1 · sensory'
          : a?.id.startsWith('Deer')
            ? 'Grazer'
            : host
              ? 'Geodesic'
              : 'Tracked pose') +
      ' · ' +
      (a?.action ?? '—') +
      '\n' +
      screen.metrics();
    el('events').textContent =
      'Session ' +
      (host ? world.session : (client?.net.wire.session ?? '—')) +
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
  const snapshot = new PlanetStore(cognitive ? 'cognitive' : 'manual');
  async function restoreMind(s: Awaited<ReturnType<PlanetStore['load']>>) {
    check(
      !election &&
        !clock.links.size &&
        !clock.busy &&
        clock.health === 'PAUSED' &&
        world.tick === 0,
    );
    const manager = new RegionSnapshotManager();
    const p = await manager.restore(s);
    upgradeMinds(p, mobile);
    const upgraded = await manager.seal(p);
    await clock.exclusive(() =>
      world.restoreAsNew({ load: async () => upgraded, save: async () => {} }),
    );
    status('Restored as a new session');
    show();
  }
  if (cognitive) {
    const file = el('importMind') as HTMLInputElement;
    file.onchange = () =>
      void (async () => {
        const f = file.files?.[0];
        check(f && f.size < 128000);
        await restoreMind(JSON.parse(await f.text()));
      })().catch(fail);
  }
  async function action(label: string) {
    const slot = roleSlot(),
      l = link();
    if (label === 'Start new session') {
      for (const name of Object.keys(settings))
        if (el(name)) params.set(name, input(name).value);
      location.search = params.toString();
      return;
    }
    if (
      election &&
      (!election.ready || !election.status.endsWith('elected')) &&
      !['Follow', '+', '−', 'Export report', 'Disconnect'].includes(label)
    )
      throw Error('Waiting for elected coordinator');
    if (label === 'Pair by code') {
      if (host) {
        await action('Create offer');
        const { room } = await post(base, 'signal', {
          op: 'offer',
          text: input('send').value,
        });
        input('room').value = room;
        status('Share pairing code privately');
        const pending = link();
        while (pending?.net.state === 'signaling' && link() === pending) {
          await new Promise((resolve) => setTimeout(resolve, 750));
          const { text } = await post(base, 'signal', { op: 'poll', room });
          if (text && link() === pending) {
            input('receive').value = text;
            await action('Finish pairing');
            break;
          }
        }
      } else {
        const room = input('room').value.trim();
        input('receive').value = (
          await post(base, 'signal', { op: 'read', room })
        ).text;
        await action('Answer');
        await post(base, 'signal', {
          op: 'answer',
          room,
          text: input('send').value,
        });
      }
      return;
    }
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
        world.session,
        lane,
        () => clock.selected,
        status,
        (x) => {
          if (host) clock.lost(x);
          else if (el('consent'))
            (el('consent') as HTMLInputElement).checked = false;
        },
        trial,
        iceConfig(input('ice').value),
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
          ['diagnostics', 'status', 'regions', 'links', 'events']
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
      if (label === 'Recover ' + face) {
        await clock.recover();
        return;
      }
      if (cognitive) {
        if (label === 'Run learning experiment') return experiment(modelText);
        if (label === 'Reset experiment') {
          location.reload();
          return;
        }
        if (label === 'Export checkpoint') {
          const link = document.createElement('a');
          link.href = URL.createObjectURL(
            new Blob([JSON.stringify(await journal.load())], {
              type: 'application/json',
            }),
          );
          link.download = 'private-minds.json';
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          return;
        }
        if (label === 'Restore checkpoint' || label === 'Restore') {
          if (world.tick || world.state.revision > 1)
            throw Error('Reset experiment before restoring a checkpoint');
          const { s, previous } = await recoverManual(snapshot);
          await restoreMind(s);
          if (previous) status('Recovered previous complete checkpoint');
          return;
        }
      }
      if (label === 'Snapshot' || label === 'Save checkpoint') {
        const start = performance.now();
        const record = await journal.load();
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
      if (label === 'Survey') await clock.exclusive(() => world.spawn(true));
      if (label === 'Spawn NPC')
        await clock.exclusive(() => world.spawn(false, cognitive, mobile));
      if (label === 'Assign ' + face || label === 'Return ' + face)
        await clock.assign(label === 'Assign ' + face);
      if (label === 'Restore') {
        check(!election && !clock.links.size && world.tick === 0);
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
        if (election && !election.ready) {
          clock.health = 'PAUSED';
          throw Error('Waiting for quorum');
        }
        if (
          ((scheduled >= 0 && world.tick >= scheduled) ||
            (params.has('balance') &&
              clock.lastDuration > 30 &&
              clock.selected.actors.length >= 2)) &&
          clock.selected.owner === coordinator &&
          clock.remote?.ready &&
          clock.remote.ack === world.tick &&
          mode !== 'TRUSTED_LOCAL'
        ) {
          scheduled = -1;
          clock.health = 'PAUSED';
          await clock.assign(true);
          clock.health = 'ACTIVE';
        }
        await clock.step();
        show();
      } catch (e) {
        fail(e);
      }
    timer = window.setTimeout(
      run,
      Math.max(5, screen.interval - performance.now() + start),
    );
  }
  if (host) {
    if (election) {
      const poll = () => void election!.poll(world);
      const beat = setInterval(poll, 650);
      document.addEventListener('visibilitychange', () =>
        document.hidden ? election!.leave() : poll(),
      );
      window.addEventListener('pagehide', () => {
        clearInterval(beat);
        election!.leave();
      });
      poll();
    } else
      await world.transact((p) => {
        if (!cognitive) return;
        upgradeMinds(p, mobile);
        const east = p.regions[0],
          front = p.regions.find((x) => x.id === 'F')!;
        const friend = front.actors.find((x) => x.brain)!;
        front.actors = front.actors.filter((x) => x !== friend);
        const fern = east.actors.find((x) => x.brain)!;
        Object.assign(friend, w.travel(fern, -0.5));
        east.actors.push(friend);
        for (const x of [friend, fern])
          x.vitals = { ...x.vitals, hunger: 0.85 };
      });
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
