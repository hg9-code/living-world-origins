import './lab.css';
import { engine } from '../host/engine';
import { RegionSnapshotManager, PlanetStore } from '../planet/state';
import { report } from './population';
import { capabilities } from './navigation';
import {
  cell,
  decode,
  journey,
  locate,
  terrain,
  surface,
  evaluate,
  kinds,
  type Kind,
} from './terrain';
const colors: Record<Kind, string> = {
  grass: '#9fae66',
  forest: '#33644c',
  ford: '#83d8cc',
  deep: '#277c98',
  bridge: '#f9cb8b',
  ocean: '#174766',
  cliff: '#373941',
  ridge: '#967970',
  pass: '#dcc68f',
  heat: '#ec7649',
  rock: '#525662',
  ice: '#a6dcff',
  cold: '#d5eded',
  scree: '#c19375',
};
const label = [
  'Đồng cỏ',
  'Rừng rậm',
  'Nước nông',
  'Sông sâu',
  'Cầu',
  'Đại dương',
  'Vách đá',
  'Dốc đứng',
  'Đèo',
  'Nắng nóng',
  'Đá tảng',
  'Băng',
  'Giá rét',
  'Đá vụn',
];
export async function demo() {
  const sim = await engine(
    await (await fetch(import.meta.env.BASE_URL + 'models/q1.json')).text(),
  );
  const manager = new RegionSnapshotManager(),
    store = new PlanetStore('ecology-lab-v1');
  let snap = await sim.create(crypto.randomUUID(), 73, true),
    p = await sim.restore(snap),
    playing = false,
    busy = false;
  document.body.className = 'eco';
  document.body.innerHTML = `<main><div class="chart"><div class="mast"><div><small>ORIGINS　 /　 11</small><h1>Atlas sinh thái</h1></div><b id="time"></b></div>
 <canvas width="792" height="792" aria-label="Bản đồ khu vực"></canvas>
 <div class="key">${kinds.map((k, i) => '<div><i style="background:' + colors[k] + '"></i>' + label[i] + '</div>').join('')}</div></div>
 <section><a href="./">← Living World</a><h2>Điều hướng</h2>
 <select aria-label="Cá thể"></select>
 <p>Chọn điểm trên bản đồ để giao đích. Đường trắng là lộ trình dự kiến, dấu × là địa hình bị loại. Ô số xanh lá và xanh lam chỉ lượng cây và nước.</p>
 <div class="controls"><button id="run">Chạy</button><button id="step">+1 tick</button><button id="trial">Thử 60 tick</button></div>
 <pre id="details"></pre><h2>Quần thể</h2><pre id="stats"></pre>
 <div class="controls"><button id="save">Lưu</button><button id="restore">Khôi phục</button><button id="reset">Tạo lại</button></div><p id="message" role="status">Seed 73 · Chạy cục bộ</p></section></main>`;
  const el = (id: string) => document.getElementById(id)!,
    select = document.querySelector('select')!,
    canvas = document.querySelector('canvas')!,
    c = canvas.getContext('2d')!;
  function draw() {
    const life = p.life!,
      s = report(p),
      actors = p.regions.flatMap((r) => r.actors);
    const ids = actors.map((a) => a.id).sort();
    if (ids.join() !== [...select.options].map((o) => o.value).join()) {
      const old = select.value;
      select.replaceChildren(...ids.map((id) => new Option(id)));
      select.value = ids.includes(old) ? old : 'Nova';
    }
    const a = actors.find((x) => x.id === select.value)!,
      n = locate(a.up),
      { f } = decode(n),
      tick = p.regions[0].tick,
      j = life.trips[a.id],
      cap = capabilities(life, a);
    const xy = (id: number) => {
      const { x, y } = decode(id);
      return [(16 + x) * 24 + 12, (16 - y) * 24 + 12] as const;
    };
    for (let x = -16; x <= 16; x++)
      for (let y = -16; y <= 16; y++) {
        const id = cell(x, y, f),
          k = terrain(id, tick),
          [u, v] = xy(id);
        c.fillStyle = colors[k];
        c.fillRect(u - 12, v - 12, 24, 24);
        c.fillStyle = 'rgba(25,41,26,.1)';
        c.fillRect(u - 12, v - 12, 24, 1);
        c.fillRect(u - 12, v - 12, 1, 24);
        if (k === 'forest' || k === 'ridge' || k === 'deep' || k === 'heat') {
          c.fillStyle = '#ffffff88';
          c.font = '16px sans-serif';
          c.fillText(
            k === 'forest'
              ? '♠'
              : k === 'ridge'
                ? '▲'
                : k === 'heat'
                  ? '☀'
                  : '≈',
            u - 7,
            v + 5,
          );
        }
      }
    for (const patch of p.regions.find((r) => r.id === f)!.patches) {
      const [x, y] = xy(locate(patch.up));
      c.fillStyle = patch.kind === 'plant' ? '#123f2b' : '#124669';
      c.fillRect(x - 9, y - 9, 18, 18);
      c.font = 'bold 14px sans-serif';
      c.fillStyle = '#fffae5';
      c.fillText(String(patch.stock), x - 4, y + 5);
    }
    if (j) {
      c.strokeStyle = 'white';
      c.lineWidth = 4;
      c.setLineDash([6, 4]);
      c.beginPath();
      c.moveTo(...xy(n));
      for (const m of j.route) {
        if (decode(m).f !== f) break;
        c.lineTo(...xy(m));
      }
      c.stroke();
      c.setLineDash([]);
      if (decode(j.goal).f === f) {
        c.beginPath();
        c.arc(...xy(j.goal), 10, 0, Math.PI * 2);
        c.stroke();
      }
      c.font = 'bold 22px sans-serif';
      c.fillStyle = '#ffc7a3';
      for (const m of j.rejected)
        if (decode(m).f === f) {
          const [x, y] = xy(m);
          c.fillText('×', x - 6, y + 7);
        }
    }
    for (const b of [...actors.filter((b) => b !== a), a]) {
      const id = locate(b.up);
      if (decode(id).f !== f) continue;
      const [x, y] = xy(id);
      c.fillStyle = a === b ? '#ffdc63' : '#fff';
      c.strokeStyle = '#152e31';
      c.lineWidth = 3;
      c.beginPath();
      c.arc(x, y, b === a ? 10 : 6, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      if (b === a) {
        c.font = 'bold 17px sans-serif';
        c.fillStyle = '#132620';
        c.fillText(b.id, Math.min(x + 12, 710), y + 5);
      }
    }
    const h = s.habitats.find((h) => h.face === f)!;
    el('time').textContent = f + '　/　Tick ' + tick;
    el('run').textContent = playing ? 'Tạm dừng' : 'Chạy';
    el('details').textContent = [
      label[kinds.indexOf(terrain(n, tick))] + ' · ' + a.action,
      'Năng lượng ' +
        a.vitals.energy.toFixed(2) +
        ' · Sức khỏe ' +
        a.vitals.health.toFixed(2),
      'Dốc ≤ ' + cap.slope + '° · Lội ≤ ' + cap.wade + ' m',
      j?.status ?? 'Tự hành',
      'Lập tuyến ' +
        (j?.attempts ?? 0) +
        ' · Rủi ro đã gặp ' +
        (j?.exposure ?? 0),
      'Loại: ' +
        ([
          ...new Set(
            j?.rejected.flatMap(
              (m) => evaluate(surface(terrain(m, tick)), cap).reasons,
            ),
          ),
        ].join(', ') || '—'),
    ].join('\n');
    el('stats').textContent = [
      'Toàn cầu ' + s.alive + ' · Hươu ' + s.deer + ' · Thế hệ ' + s.generation,
      'Sinh ' + s.births + ' · Chết ' + s.deaths + ' · Di cư ' + s.migrations,
      'Shannon ' + s.shannon.toFixed(3) + ' · Lượt ăn/uống ' + a.meals,
      'Vùng ' + f + ' · Cây ' + h.food + ' · Nước ' + h.water,
      'Phù hợp ' + h.suitability.toFixed(2) + ' · Sức chứa ' + h.capacity,
    ].join('\n');
  }
  async function perform(task: () => Promise<void>) {
    if (busy) return;
    busy = true;
    try {
      await task();
      draw();
    } catch (e) {
      playing = false;
      el('message').textContent = String(e);
    } finally {
      busy = false;
    }
  }
  async function next(count = 1) {
    for (let i = 0; i < count; i++) snap = await sim.advance(snap);
    p = await sim.restore(snap);
  }
  canvas.onclick = (e) =>
    perform(async () => {
      const n = locate(
        p.regions.flatMap((r) => r.actors).find((a) => a.id === select.value)!
          .up,
      );
      if (e.offsetX >= canvas.clientWidth || e.offsetY >= canvas.clientHeight)
        return;
      const goal = cell(
        Math.floor((e.offsetX * 33) / canvas.clientWidth) - 16,
        16 - Math.floor((e.offsetY * 33) / canvas.clientHeight),
        decode(n).f,
      );
      const old = p.life!.trips[select.value];
      p.life!.trips[select.value] = {
        ...journey(goal),
        seen: old?.seen ?? [],
        exposure: old?.exposure ?? 0,
      };
      snap = await manager.seal(p);
    });
  select.onchange = draw;
  el('run').onclick = () => {
    playing = !playing;
    draw();
  };
  el('step').onclick = () => perform(() => next());
  el('trial').onclick = () =>
    perform(async () => {
      playing = false;
      await next(60);
    });
  el('save').onclick = () =>
    perform(async () => {
      await store.save(snap);
      el('message').textContent = 'Đã lưu · Tick ' + p.regions[0].tick;
    });
  el('restore').onclick = () =>
    perform(async () => {
      playing = false;
      const saved = await store.load(),
        world = await sim.restore(saved);
      if (!world.life) throw Error('Schema');
      p = world;
      snap = saved;
      el('message').textContent = 'Đã khôi phục';
    });
  el('reset').onclick = () =>
    perform(async () => {
      playing = false;
      snap = await sim.create(crypto.randomUUID(), 73, true);
      p = await sim.restore(snap);
    });
  draw();
  setInterval(() => {
    if (playing) void perform(() => next());
  }, 150);
}
