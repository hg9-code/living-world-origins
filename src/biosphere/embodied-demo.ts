import '../planet/planet.css';
import { engine } from '../host/engine';
import { render } from '../planet/render';
import { HabitatGlobe } from './globe';

export async function demo() {
  const response = await fetch(import.meta.env.BASE_URL + 'models/q1.json');
  if (!response.ok) throw Error('Không tải được mô hình Q1');
  const sim = await engine(await response.text());
  let snapshot = await sim.create(crypto.randomUUID(), 73, true);
  let frame = await sim.view(snapshot);
  document.body.className = 'planet';
  document.body.innerHTML = `<article><section class="space"><canvas aria-label="Hành tinh 3D"></canvas></section>
  <section class="desk"><a href="./">← Origins</a><h1>Hành tinh sống</h1>
  <p id="notice" role="status">Khởi tạo WebGL 2…</p>
  <label>Góc nhìn <select id="camera"><option value="planet">Hành tinh</option><option value="region">Khu vực</option>
  <option value="follow">Theo NPC</option><option value="first">Mắt NPC</option><option value="free">Tự do</option></select></label>
  <label>NPC <select id="actor"><option>Nova</option><option>Fern-E</option><option>Fern-F</option></select></label>
  <button id="run">Chạy</button><button id="step">+1 tick</button>
  <p>Kéo để xoay hành tinh. Cuộn để thu phóng.</p><pre id="state"></pre></section></article>`;
  const camera = document.querySelector<HTMLSelectElement>('#camera')!;
  const actor = document.querySelector<HTMLSelectElement>('#actor')!;
  const run = document.querySelector<HTMLButtonElement>('#run')!;
  const notice = document.querySelector('#notice')!;
  const state = document.querySelector('#state')!;
  const screen = render(
    document.querySelector('canvas')!,
    new HabitatGlobe(frame.radius, frame.seed),
    () => frame.regions,
    () => actor.value,
    true,
  );
  let playing = false,
    pending = false;
  function show() {
    const region = frame.regions.find((region) =>
      region.actors.some((a) => a.id === actor.value),
    )!;
    const npc = region.actors.find((a) => a.id === actor.value)!;
    notice.textContent =
      'Tick ' + region.tick + ' · ' + (playing ? 'Đang chạy' : 'Tạm dừng');
    state.textContent =
      region.id +
      ' · ' +
      npc.action +
      '\n' +
      npc.distance.toFixed(2) +
      ' m · ' +
      region.ambient.toFixed(1) +
      ' °C';
  }
  async function step() {
    if (pending) return;
    pending = true;
    try {
      snapshot = await sim.advance(snapshot);
      frame = await sim.view(snapshot);
      show();
    } catch (error) {
      playing = false;
      run.textContent = 'Chạy';
      notice.textContent = String(error);
    } finally {
      pending = false;
    }
  }
  camera.onchange = () => screen.view(camera.value);
  actor.onchange = show;
  run.onclick = () => {
    playing = !playing;
    run.textContent = playing ? 'Tạm dừng' : 'Chạy';
    show();
  };
  document.querySelector<HTMLButtonElement>('#step')!.onclick = () =>
    void step();
  setInterval(() => {
    if (playing) void step();
  }, 180);
  show();
}
