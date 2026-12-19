import '../planet/planet.css';
import { engine } from '../host/engine';
import { render } from '../planet/render';
import { HabitatGlobe } from './globe';
import { authority, models, scales } from './authority';
import { geography, landmarks } from './geography';
import { point } from './terrain';
import { tangent, type V } from '../planet/geometry';
import { loadLibrary, type Library } from './library';
import { terrainProfiler } from './terrain-profiler';

export async function demo(exploration = false) {
  const response = await fetch(import.meta.env.BASE_URL + 'models/q1.json');
  if (!response.ok) throw Error('Không tải được mô hình Q1');
  const sim = await engine(await response.text());
  // ?world=legacy|compatible|natural and ?radius=32|128|512 select the
  // authoritative world model of this local demo world (default: legacy).
  const query = new URLSearchParams(location.search);
  // Development-only terrain profiling: ?profile=terrain.
  if (query.get('profile') === 'terrain') terrainProfiler.enable();
  const rules = (query.get('world') ?? 'legacy') as keyof typeof models;
  const radius = Number(query.get('radius') ?? 32);
  if (!(rules in models) || !Object.values(scales).includes(radius as 32))
    throw Error('Unknown world or radius');
  let snapshot = await sim.create(crypto.randomUUID(), 73, true, {
    model: models[rules],
    radius,
  });
  let frame = await sim.view(snapshot);
  document.body.className = 'planet';
  document.body.innerHTML = `<article><section class="space"><canvas aria-label="Hành tinh 3D"></canvas></section>
  <section class="desk"><a href="./">← Origins</a><h1>Hành tinh sống</h1>
  <p id="notice" role="status">Khởi tạo WebGL 2…</p>
  <label>Góc nhìn <select id="camera"><option value="planet">Hành tinh</option><option value="region">Khu vực</option>
  <option value="follow">Theo NPC</option><option value="first">Mắt NPC</option><option value="free">Tự do</option>${exploration ? '<option value="ground">Mặt đất</option>' : ''}</select></label>
  <label>NPC <select id="actor"><option>Nova</option><option>Fern-E</option><option>Fern-F</option></select></label>
  ${exploration ? '<label>Địa điểm <select id="landmark"><option value="">Gần NPC</option><option value="0,5">Rừng</option><option value="2,2">Bờ sông</option><option value="11,0">Bờ biển</option><option value="-3,-2">Đèo</option></select></label>' : ''}
  <button id="run">Chạy</button><button id="step">+1 tick</button>
  <p>Kéo để xoay hành tinh. Cuộn để thu phóng. ${exploration ? 'WASD để di chuyển, Q/E để hạ hoặc nâng độ cao khi bay.' : ''}</p>${exploration ? '<details><summary>Chẩn đoán địa hình</summary><output id="metrics"></output></details>' : ''}<pre id="state"></pre></section></article>`;
  const camera = document.querySelector<HTMLSelectElement>('#camera')!;
  const actor = document.querySelector<HTMLSelectElement>('#actor')!;
  const run = document.querySelector<HTMLButtonElement>('#run')!;
  const notice = document.querySelector('#notice')!;
  const state = document.querySelector('#state')!;
  let library: Library | undefined;
  if (exploration) {
    notice.textContent = 'Đang tải thư viện GLB…';
    // Required assets: a failure is shown instead of substituting primitives.
    library = await loadLibrary();
    terrainProfiler.record('glb.load', library.loadMs);
  }
  // Landmark viewpoints of this geography: the nearest clear standing spot
  // (no trunk, rock or water within 0.9 m) in the land cell next to each
  // feature, stepping back from the feature.
  const globe = new HabitatGlobe(frame.radius, frame.seed, frame.world);
  const spots = () =>
    landmarks(geography(frame.seed, models[rules].geography)).map((l) => {
      const A = authority(globe),
        base = point(l.stand),
        away = tangent(base, point(l.look)).map((x) => -x) as V;
      let up = base;
      for (let d = 0; d <= 3; d += 0.25) {
        const v = globe.travel({ up: base, forward: away }, d).up;
        if (A.standable(v, 1.5)) {
          up = v;
          break;
        }
      }
      return { name: l.name, up, look: l.look };
    });
  const screen = render(
    document.querySelector('canvas')!,
    globe,
    () => frame.regions,
    () => actor.value,
    true,
    exploration,
    library,
  );
  if (library) {
    (window as unknown as { __origins: unknown }).__origins = {
      library: { ms: library.loadMs, bytes: library.bytes, files: library.files },
      world: { model: frame.world, radius: frame.radius, version: frame.version },
      profile: () => screen.profile(),
      profileReset: () => screen.profileReset(),
      clearNear: (up: V, metres: number) => {
        const A = authority(globe);
        const f = tangent(up, [0, 1, 0]);
        for (let k = 0; k < 16; k++) {
          const t = (k * Math.PI) / 8;
          const side = globe.travel({ up, forward: f }, 0).forward;
          const heading: V = [
            side[0] * Math.cos(t) + (up[1] * side[2] - up[2] * side[1]) * Math.sin(t),
            side[1] * Math.cos(t) + (up[2] * side[0] - up[0] * side[2]) * Math.sin(t),
            side[2] * Math.cos(t) + (up[0] * side[1] - up[1] * side[0]) * Math.sin(t),
          ];
          const v = globe.travel({ up, forward: heading }, metres).up;
          if (A.standable(v, 1.5) && Math.abs(A.relief.sample(v).height - A.relief.sample(up).height) < 0.6)
            return v;
        }
        return up;
      },
      landmarks: () =>
        spots().map((l) => ({ name: l.name, stand: l.up, look: point(l.look) })),
      terrain: () => screen.terrain(),
      warmup: () => screen.warmup(),
      memory: () => screen.memory(),
      orbit: (yaw: number, pitch: number, zoom: number) =>
        screen.orbit(yaw, pitch, zoom),
      stand: (
        up: [number, number, number],
        forward: [number, number, number],
        pitch?: number,
      ) => screen.stand(up, forward, pitch),
      actorUp: (id: string) => screen.actorUp(id),
      metrics: () => ({
        fps: screen.fps(),
        summary: screen.metrics(),
        triangles: screen.triangles(),
        patches: screen.detail(),
      }),
    };
  }
  if (exploration)
    setInterval(() => {
      document.querySelector('#metrics')!.textContent =
        screen.detail() +
        ' mảnh · ' +
        screen.metrics() +
        ' · ' +
        screen.fps() +
        ' FPS · ' +
        (() => {
          const t = screen.terrain();
          return t
            ? Math.round(screen.triangles() / 1000) +
                'k tam giác · ' +
                t.instances +
                ' GLB · chờ ' +
                t.pending +
                ' · cache ' +
                t.cached
            : '';
        })() +
        ' · XYZ ' +
        screen
          .position()
          .map((x) => x.toFixed(3))
          .join(' ');
    }, 500);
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
  const landmark = document.querySelector<HTMLSelectElement>('#landmark');
  if (landmark && rules !== 'legacy') {
    // Viewpoints found in this world's geography (no fixture coordinates).
    const names: Record<string, string> = {
      coast: 'Bờ biển',
      river: 'Bờ sông',
      bridge: 'Cầu',
      pass: 'Đèo',
      forest: 'Rừng',
      ridge: 'Núi',
    };

    landmark.replaceChildren(
      new Option('Gần NPC', ''),
      ...spots().map((l, i) => new Option(names[l.name], String(i))),
    );
    landmark.onchange = () => {
      camera.value = 'ground';
      const l = spots()[Number(landmark.value)];
      if (!l) return screen.landmark(undefined);
      screen.stand(l.up, tangent(l.up, point(l.look)), 0.05);
    };
  } else if (landmark)
    landmark.onchange = () => {
      camera.value = 'ground';
      screen.landmark(
        landmark.value
          ? (landmark.value.split(',').map(Number) as [number, number])
          : undefined,
      );
    };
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
