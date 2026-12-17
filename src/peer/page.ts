import './peer.css';
import { Session } from './session';
import { id } from './wire';
import { signal } from './network';
import { WorkerPool } from '../workers/pool';
import { browserWorker } from '../workers/browser';
import { LiveSession } from '../workers/live';
import { stride } from '../workers/codec';
import { pinned } from '../workers/protocol';
import { decode } from '../workers/models';
import { IndexedStore } from '../workers/storage';
import { version } from '../../package.json';

export async function openLab() {
  document.documentElement.lang = 'en';
  document.body.className = 'lab';
  document.body.innerHTML = `<article><a href="./">← Living World</a><h1>Peer lab</h1>
 <p>Pair two browsers over a private channel. Exchange invitations only with someone you trust. Signaling can reveal network addresses.</p>
 <div class="columns"><section><small>01 / Pair devices</small>
 <p>A creates an offer. B pastes it and chooses Answer. A pastes B’s answer and chooses Finish pairing.</p>
 <button id="create">Create offer</button>
 <label for="incoming">Received from the other browser</label>
 <textarea id="incoming" placeholder="Paste A’s offer here on B" spellcheck="false" autocomplete="off"></textarea>
 <div><button id="answer">Answer</button><button id="finish" disabled>Finish pairing</button><button>Disconnect</button></div>
 <div id="outbox" hidden><label for="outgoing">Send to the other browser</label>
 <textarea id="outgoing" readonly spellcheck="false"></textarea><button>Copy</button></div>
 <output id="pairHint" role="status"></output>
 <div id="countdown" role="timer"></div>
 <output id="connection"></output>
 <label for="allow"><input id="allow" type="checkbox" autocomplete="off" aria-describedby="permission" disabled> Accept training requests for this session</label>
 <div id="permission" role="status">Pair first. Enable this on the browser that answers the offer.</div>
 <label><input id="share" type="checkbox" autocomplete="off" disabled> Allow coordinator sensory samples</label>
 </section><section><small>02 / Run an experiment</small>
 <p>Continue Q1 from episode 7,500. Only the coordinator can request remote work. Retry starts again from Q1.</p>
 <div><button>Local 32</button><button>Remote 32</button><button>Remote 256</button><button>Cancel</button><button>Retry</button></div>
 <output id="progress"></output>
 <div><button>Offer Q1</button><button>Request Q1</button><button>Save replica</button><button>Save passing candidate</button></div>
 <p>Saving keeps candidates inactive. Start a local habitat on the coordinator to collect samples.</p>
 <div><button>Start habitat</button><button>Send samples</button></div>
 <canvas hidden width="480" height="240" aria-label="Coordinator habitat"></canvas></section>
 <section><small>03 / Diagnostics</small><pre id="stats"></pre></section>
 <section><small>04 / Activity</small><pre id="log" role="log"></pre><button>Export activity</button></section></div></article>`;
  const el = (key: string) => document.getElementById(key)!;
  const lines: string[] = [];

  function log(s: string) {
    lines.unshift(s);
    lines.length = Math.min(16, lines.length);
    el('log').textContent = lines.join('\n');
  }
  if (
    !window.isSecureContext ||
    !crypto.subtle ||
    !window.RTCPeerConnection ||
    !window.Worker
  ) {
    log('Requires localhost or HTTPS, Web Crypto, WebRTC and module workers');
    return;
  }
  const base = await (
    await fetch(import.meta.env.BASE_URL + 'models/q1.json')
  ).text();
  if ((await decode(base)).id !== pinned) throw Error('Missing Q1');
  const s = new Session(base, (message) => {
      log(message);
      if (s.net?.state === 'closed') el('pairHint').textContent = message;
      else if (message === 'Capabilities received')
        el('pairHint').textContent = 'Connected';
    }),
    box = el('incoming') as HTMLTextAreaElement,
    outgoing = el('outgoing') as HTMLTextAreaElement,
    pool = new WorkerPool(browserWorker, 2);
  const allow = el('allow') as HTMLInputElement,
    share = el('share') as HTMLInputElement;
  const canvas = document.querySelector('canvas')!,
    ctx = canvas.getContext('2d')!;
  let live: LiveSession | undefined;
  const gpu = !!document.createElement('canvas').getContext('webgl2');
  let storage = 'unavailable',
    replica = 'absent';
  try {
    const store = new IndexedStore();
    if ((await store.read('replica')) === base) replica = 'available';
    storage = 'available';
  } catch {
    try {
      const req = indexedDB.open('origins-local-v1');
      req.onsuccess = () => {
        storage = 'available';
        req.result.close();
      };
    } catch {
      /* optional */
    }
  }
  function updateConsent() {
    const n = s.net;
    const ready = n?.state === 'open' && !!s.caps;
    allow.disabled = !ready || !!n?.host;
    share.disabled = !ready;
    allow.checked = s.train;
    share.checked = s.share;
    const hint = !n
      ? 'Pair first. Enable this on the browser that answers the offer.'
      : n.state === 'closed'
        ? 'Disconnected. Pair again to grant permission.'
        : n.host
          ? 'Coordinator • Enable training on the other browser (helper).'
          : !ready
            ? 'Waiting for the coordinator to finish pairing.'
            : s.train
              ? 'Training enabled on this helper. Keep this window visible.'
              : 'Helper connected. Check the box to accept training requests.';
    const status = el('permission');
    if (status.textContent !== hint) status.textContent = hint;
  }
  allow.onchange = () => {
    s.setTraining(allow.checked);
    updateConsent();
  };
  share.onchange = () => {
    s.share = share.checked;
    s.advertise();
  };
  updateConsent();
  let busy = false;
  const hint = (text: string) => {
    el('pairHint').textContent = text;
    log(text);
  };
  function controls() {
    const n = s.net;
    const active = !!n && n.state !== 'closed';
    const waiting =
      active &&
      n.host &&
      n.pc.signalingState === 'have-local-offer' &&
      !!outgoing.value;
    (el('create') as HTMLButtonElement).disabled =
      busy || active || !!box.value.trim();
    (el('answer') as HTMLButtonElement).disabled =
      busy || active || !box.value.trim();
    (el('finish') as HTMLButtonElement).disabled =
      busy || !waiting || !box.value.trim();
    box.disabled = busy || (active && !waiting);
    box.placeholder = waiting
      ? 'Paste B’s answer here on A'
      : active
        ? 'Disconnect to start again'
        : 'Paste A’s offer here on B';
    if ((!active || n?.state === 'open') && outgoing.value) outgoing.value = '';
    el('outbox').hidden = !outgoing.value;
    const seconds = n?.remainingSeconds ?? 0;
    const time =
      Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    el('countdown').textContent =
      waiting && seconds ? 'Time to paste B’s answer on A • ' + time : '';
  }
  box.oninput = controls;
  controls();
  async function action(label: string) {
    const n = s.net;
    switch (label) {
      case 'Create offer':
      case 'Answer': {
        const host = label === 'Create offer';
        const session = host ? id() : signal(box.value, 'offer').session;
        if (!host && live) throw Error('Reload before switching authority');
        const next = s.connect(host, session);
        busy = true;
        controls();
        updateConsent();
        try {
          if (!host) await next.accept(box.value);
          const text = await next.describe();
          if (next === s.net && next.state !== 'closed') {
            box.value = '';
            outgoing.value = text;
            hint(
              host
                ? 'Offer ready. Copy it to B, then paste B’s answer above.'
                : 'Answer ready. Send it to A now and choose Finish pairing there. Browser ICE checks can expire before A’s timer.',
            );
          }
        } catch (e) {
          next.close(
            e instanceof Error && !(e instanceof DOMException)
              ? e.message
              : 'Signaling failed. Start a new session.',
          );
        } finally {
          busy = false;
          controls();
        }
        break;
      }
      case 'Export activity': {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(
          new Blob([lines.join('\n')], { type: 'text/plain' }),
        );
        a.download = 'origins-activity.txt';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        break;
      }
      case 'Copy':
        try {
          await navigator.clipboard.writeText(outgoing.value);
          hint('Copied. Paste into the other browser.');
        } catch {
          outgoing.select();
          hint('Copy the selected invitation manually.');
        }
        break;
      case 'Finish pairing':
        if (!n?.host) throw Error('Create offer first');
        busy = true;
        controls();
        try {
          await n.accept(box.value);
          box.value = '';
          outgoing.value = '';
          hint('Answer accepted. Waiting for the WebRTC channel.');
        } finally {
          busy = false;
          controls();
        }
        break;
      case 'Disconnect':
        if (n?.state === 'open') n.send('DISCONNECT', null);
        n?.close();
        box.value = '';
        outgoing.value = '';
        controls();
        updateConsent();
        break;
      case 'Local 32':
        s.start(32, true);
        break;
      case 'Remote 32':
        s.start(32);
        break;
      case 'Remote 256':
        s.start(256);
        break;
      case 'Retry':
        s.start(s.lastEpisodes);
        break;
      case 'Cancel':
        if (s.transfer || s.requested) n?.close('Transfer cancelled');
        else s.cancel();
        break;
      case 'Offer Q1':
        s.offer();
        break;
      case 'Request Q1':
        s.request();
        break;
      case 'Save replica':
        await s.persist(true);
        replica = 'available';
        break;
      case 'Save passing candidate':
        await s.persist(false);
        break;
      case 'Start habitat': {
        if ((n && !n.host) || live) throw Error('One coordinator habitat only');
        live = new LiveSession(pool, s.compute.scheduler, base, log);
        await live.open();
        canvas.hidden = false;
        live.start(() => {});
        log('Habitat running');
        break;
      }
      case 'Send samples': {
        if (!live || !n?.host) throw Error('Start coordinator habitat');
        const batch = await live.simulation.run('batch', 32),
          rows: number[] = [];
        for (let i = 0; i < batch.length; i += stride)
          if (batch[i] === 2) rows.push(...batch.slice(i, i + stride));
        if (!rows.length) throw Error('Wait for a Q1 decision');
        await s.sendFile(
          'EXPERIENCE',
          JSON.stringify({
            version: 1,
            observation: 1,
            action: 1,
            episode: 1,
            policy: pinned,
            seed: 460000000,
            count: rows.length / stride,
            rows,
          }),
        );
        break;
      }
    }
  }
  document
    .querySelectorAll('button')
    .forEach(
      (b) =>
        (b.onclick = () =>
          void action(b.innerText).catch((e) =>
            (b.id === 'answer' || b.id === 'finish' || b.id === 'create'
              ? hint
              : log)(
              e instanceof SyntaxError
                ? 'Invalid JSON'
                : e instanceof DOMException
                  ? 'Browser rejected operation'
                  : String(e).slice(0, 100),
            ),
          )),
    );
  let last = 0;
  const times: number[] = [];
  function frame(t: number) {
    if (last) {
      times.push(t - last);
      if (times.length > 120) times.shift();
      s.compute.scheduler.frameMs =
        times.reduce((x, y) => x + y) / times.length;
    }
    last = t;
    if (live?.frame) {
      const v = live.frame.view;
      ctx.fillStyle = '#213e31';
      ctx.fillRect(0, 0, 480, 240);
      for (const p of v.patches) {
        ctx.fillStyle =
          p.kind === 'water'
            ? '#69bddd'
            : p.kind === 'rock'
              ? '#999'
              : '#87b759';
        ctx.fillRect(235 + p.x * 13, 115 - p.y * 13, 10, 10);
      }
      for (const b of v.bodies) {
        ctx.fillStyle = b.species === 'human' ? '#ffd180' : '#efe9ce';
        ctx.beginPath();
        ctx.arc(240 + b.x * 13, 120 - b.y * 13, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  const timer = setInterval(() => {
    s.tick();
    controls();
    const n = s.net,
      j = s.job,
      m = s.compute.scheduler.frameMs;
    updateConsent();
    el('connection').textContent =
      (n?.state ?? 'offline') +
      (n?.state === 'signaling' ? ' • ICE ' + n.pc.iceConnectionState : '') +
      (!n || n.state === 'closed'
        ? ''
        : n.host
          ? ' • coordinator'
          : ' • helper') +
      (s.caps
        ? (n?.host ? ' • remote training ' : ' • local training ') +
          ((n?.host ? s.caps.train : s.train) ? 'enabled' : 'off') +
          ' • remote sharing ' +
          (s.caps.share ? 'enabled' : 'off')
        : '');
    el('progress').textContent =
      (j ? 'Working ' + j.done + ' / ' + j.episodes : 'Idle') +
      (s.transfer
        ? ' • ' +
          s.transfer.data.length +
          ' / ' +
          s.transfer.header.payload.bytes +
          ' B'
        : '');
    el('stats').textContent = [
      'Origins ' + version + ' • ' + import.meta.env.MODE + ' • protocol 1',
      navigator.userAgent,
      'WebGL2 ' + gpu + ' • WebRTC yes • Workers yes',
      'IndexedDB ' + storage + ' • Q1 replica ' + replica,
      'Q1 ' +
        pinned.slice(0, 12) +
        ' • training workers ' +
        s.compute.pool.list().length,
      'Peers ' +
        Number(!!s.caps) +
        ' • ' +
        (n?.wire.remote.slice(0, 8) || '—') +
        ' • session ' +
        (n?.wire.session.slice(0, 8) || '—'),
      'Connect ' + (n?.connectMs ?? 0) + ' ms • RTT ' + (n?.rtt ?? 0) + ' ms',
      'Sent ' +
        (n?.sent ?? 0) +
        ' B • received ' +
        (n?.received ?? 0) +
        ' B • messages ' +
        (n?.messages ?? 0),
      (1000 / (m || 1000)).toFixed(1) +
        ' fps • frame SD ' +
        Math.sqrt(
          times.reduce((a, x) => a + (x - m) ** 2, 0) / (times.length || 1),
        ).toFixed(2) +
        ' ms • round ' +
        (live?.frame?.round ?? 0),
    ].join('\n');
  }, 250);
  window.addEventListener('pagehide', () => {
    s.cancel(false);
    s.net?.close();
    live?.close();
    pool.terminate();
    clearInterval(timer);
  });
}
