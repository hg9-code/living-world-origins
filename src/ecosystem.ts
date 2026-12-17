import * as T from 'three';
import { explorer } from './glade';
import { random, type Choice } from './rl/policy';
import { WorkerPool } from './workers/pool';
import { browserWorker } from './workers/browser';
import { LiveSession } from './workers/live';
import {
  ComputePerformanceMonitor,
  AdaptiveTrainingScheduler,
} from './workers/scheduler';
import { unpack, width } from './workers/codec';
import { panel } from './workers/panel';

const names = ['S1 · Quan sát', 'S1 · Tự học', 'Q1', 'Phản xạ'];
const colors = [0xfad052, 0xf9825f, 0x68e4ed, 0xe4abff];
const verbs: Record<Choice, string> = {
  move: 'Tiến',
  retreat: 'Lùi',
  left: 'Rẽ trái',
  right: 'Rẽ phải',
  stop: 'Đứng',
  rest: 'Nghỉ',
  consume: 'Ăn',
  drink: 'Uống',
  interact: 'Chạm',
};
function herbivore(hare: boolean) {
  const g = new T.Group();
  const fur = new T.MeshLambertMaterial({ color: hare ? 0xffead1 : 0xb26b34 });
  function part(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), fur);
    m.position.set(x, y, z);
    g.add(m);
  }
  part(0, 0.35, 0, 0.32, 0.32, 0.55);
  part(0, 0.59, -0.24, 0.26, 0.27, 0.25);
  for (const x of [-0.1, 0.1]) {
    part(x, 0.78, -0.24, 0.07, hare ? 0.37 : 0.16, 0.075);
    for (const z of [-0.18, 0.18]) part(x, 0.14, z, 0.07, 0.29, 0.07);
  }
  if (hare) g.scale.setScalar(0.66);
  return g;
}
export async function ecosystem(
  canvas: HTMLCanvasElement,
  context: WebGL2RenderingContext,
) {
  const base = await (
    await fetch(import.meta.env.BASE_URL + 'models/q1.json')
  ).text();
  const monitor = new ComputePerformanceMonitor();
  const scheduler = new AdaptiveTrainingScheduler(
    monitor,
    matchMedia('(pointer:coarse)').matches,
  );
  const pool = new WorkerPool(browserWorker, 3);
  const live = new LiveSession(pool, scheduler, base, (msg) => {
    const output = document.querySelector('output');
    if (output) output.textContent = msg;
  });
  let current = await live.open();
  const dispose = await panel(pool, scheduler, live, base);
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
      live.close();
      dispose();
      pool.terminate();
    }
  });
  document.body.classList.add('watching', 'ecosystem');
  canvas.setAttribute('aria-label', 'Khu rừng với bốn NPC, hươu và thỏ');
  document.querySelector('header')!.innerHTML =
    '<small>ORIGINS / 05</small><h1>Hệ sinh thái</h1><span>Đồ họa tạm thời</span><a class="watch" href="./">← Khám phá</a>';
  document.querySelector('nav')!.innerHTML =
    `<select aria-label="Chọn NPC">${names.map((n, i) => '<option value="' + i + '">' + (i + 1) + ' · ' + n + '</option>').join('')}</select><button id="follow" aria-pressed="false">Theo dõi</button><button id="pause" aria-label="Tạm dừng">Ⅱ</button><button id="reset" aria-label="Chạy lại">↺</button>`;
  const footer = document.querySelector('footer')!;
  footer.innerHTML =
    '<div id="step"></div><div id="vitals"></div><div id="compare"></div>';
  const el = (id: string) => document.getElementById(id)!;
  const select = document.querySelector('select')!;
  const renderer = new T.WebGLRenderer({ canvas, context });
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-9, 9, 9, -9, 0.1, 120);
  scene.background = new T.Color(0x9abb61);
  const sun = new T.DirectionalLight(0xffefd2, 2);
  sun.position.set(-5, 9, 4);
  scene.add(sun, new T.HemisphereLight(0xfffaff, 0x899970, 1.8));
  let view = current.view;
  const disk = new T.CircleGeometry(1, 20).rotateX(-Math.PI / 2),
    stone = new T.DodecahedronGeometry(1);
  const tree = new T.ConeGeometry(1, 1, 7);
  // Batch static decoration by geometry to keep draw calls low.
  const transform = new T.Matrix4();
  for (const [geo, count] of [
    [tree, 1750],
    [disk, 75],
  ] as const) {
    const rng = random(12);
    const batch = new T.InstancedMesh(
      geo,
      new T.MeshLambertMaterial({ flatShading: true }),
      count,
    );
    for (let i = 0; i < count; i++) {
      const a = i * 2.39996,
        r = i < 75 ? 7.8 + 3 * rng() : 8 * Math.sqrt(rng());
      const s = i < 75 ? 0.52 + rng() * 0.42 : 0.025 + rng() * 0.035;
      const h = i < 75 ? s * 2.6 : s * 3;
      batch.setMatrixAt(
        i,
        transform
          .makeScale(s, h, s)
          .setPosition(
            r * Math.cos(a),
            geo === disk ? 0 : h / 2,
            r * Math.sin(a),
          ),
      );
      batch.setColorAt(
        i,
        new T.Color(
          geo === disk
            ? 0x648442
            : i < 75
              ? i % 2
                ? 0x26634c
                : 0x498147
              : i % 3
                ? 0x7d9d3e
                : 0xc2cb65,
        ),
      );
    }
    scene.add(batch);
  }
  const shade = new T.MeshLambertMaterial({ color: 0x678645 });
  const patches = view.patches.map((p) => {
    const group = new T.Group();
    group.position.set(p.x, 0, -p.y);
    const shadow = new T.Mesh(disk, shade);
    shadow.scale.setScalar(0.51);
    group.add(shadow);
    const water = p.kind === 'water';
    const main = new T.Mesh(
      water ? disk : stone,
      new T.MeshLambertMaterial({
        color: water ? 0x159dc2 : p.kind === 'rock' ? 0x77796b : 0x2d8149,
      }),
    );
    main.scale.setScalar(0.45);
    main.position.y = water ? 0.02 : 0.23;
    group.add(main);
    if (p.kind === 'plant' || water)
      for (let k = 0; k < 4; k++) {
        const berry = new T.Mesh(
          water ? disk : stone,
          new T.MeshLambertMaterial({ color: water ? 0x95e3e3 : 0xf64528 }),
        );
        berry.position.set(
          0.22 * Math.cos(k * 1.57),
          water ? 0.04 : 0.55,
          0.22 * Math.sin(k * 1.57),
        );
        berry.scale.setScalar(water ? 0.055 : 0.09);
        group.add(berry);
      }
    scene.add(group);
    return group;
  });
  const bodies = view.bodies.map((b, i) => {
    if (b.species !== 'human') {
      const animal = herbivore(b.species === 'hare');
      scene.add(animal);
      return animal;
    }
    const { player } = explorer(scene);
    player.scale.setScalar(0.64);
    const badge = new T.Mesh(
      new T.ConeGeometry(0.18, 0.32, 6),
      new T.MeshBasicMaterial({ color: colors[i] }),
    );
    badge.position.y = 2.25;
    badge.rotation.z = Math.PI;
    player.add(badge);
    return player;
  });
  const ring = new T.Mesh(
    new T.RingGeometry(0.48, 0.54, 32).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: 0xfffce5 }),
  );
  scene.add(ring);
  let dirty = true,
    paused = false,
    follow = false,
    selected = 0,
    last = 0;
  function report() {
    const p = unpack(
      current.senses.subarray(selected * width, (selected + 1) * width),
    ).physiology;
    const pct = (n: number) => Math.round(n * 100) + '%';
    el('step').textContent =
      `${names[selected]} · ${current.round} / 180 · ${view.bodies[selected].health > 0 ? verbs[view.bodies[selected].action as Choice] : 'Kiệt sức'}`;
    el('vitals').textContent =
      `Đói ${pct(p.hunger)} · Khát ${pct(p.thirst)} · Máu ${pct(p.health)} · Sức ${pct(p.energy)}`;
    el('compare').innerHTML = view.bodies
      .slice(0, 4)
      .map(
        (b, i) =>
          `<span style="color:#${colors[i].toString(16)}">${i + 1} ${b.health > 0 ? verbs[b.action as Choice] : '—'}</span>`,
      )
      .join('');
  }
  function resize() {
    dirty = true;
    const a = innerWidth / innerHeight;
    camera.right = Math.max(7.5, 9 * a) * (follow ? 0.48 : 1);
    camera.left = -camera.right;
    camera.top = camera.right / a;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight, false);
  }
  window.addEventListener('resize', resize);
  resize();
  select.onchange = () => {
    dirty = true;
    selected = Number(select.value);
    report();
  };
  el('follow').onclick = () => {
    follow = !follow;
    el('follow').setAttribute('aria-pressed', String(follow));
    resize();
  };
  function pause(value: boolean) {
    dirty = true;
    paused = scheduler.scenePaused = live.paused = value;
    el('pause').textContent = paused ? '▶' : 'Ⅱ';
    el('pause').setAttribute('aria-label', paused ? 'Tiếp tục' : 'Tạm dừng');
  }
  el('pause').onclick = () => pause(!paused);
  function place() {
    view.bodies.forEach((b, i) => bodies[i].position.set(b.x, 0, -b.y));
    report();
  }
  el('reset').onclick = async () => {
    await live.reset();
    pause(false);
  };
  place();
  live.start((next) => {
    dirty = true;
    current = next;
    view = next.view;
    if (!next.round) place();
    if (!view.bodies.some((b) => b.active)) pause(true);
    report();
  });
  function frame(time: number) {
    if (last && time > last) {
      const dt = time - last;
      monitor.add('frame', dt);
      scheduler.frameMs = scheduler.frameMs
        ? 0.9 * scheduler.frameMs + 0.1 * dt
        : dt;
    }
    last = time;
    if (paused && !dirty) {
      requestAnimationFrame(frame);
      return;
    }
    dirty = false;
    patches.forEach((g, i) => {
      g.visible = view.patches[i].stock > 0;
    });
    view.bodies.forEach((b, i) => {
      const g = bodies[i];
      g.visible = b.health > 0;
      g.position.x += (b.x - g.position.x) * 0.18;
      g.position.z += (-b.y - g.position.z) * 0.18;
      g.rotation.y = b.angle - Math.PI / 2;
    });
    const p = bodies[selected].position;
    ring.position.set(p.x, 0.05, p.z);
    const x = follow ? p.x : 0,
      z = follow ? p.z : 0;
    camera.position.set(x, 14, z + 9);
    camera.lookAt(x, 0, z);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
