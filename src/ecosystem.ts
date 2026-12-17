import * as T from 'three';
import { explorer } from './glade';
import { PolicyValidator } from './rl/checkpoint';
import { controller } from './rl/evaluator';
import { random, type Choice, type Table } from './rl/policy';
import { MultiAgentEnvironment } from './social/environment';
import { ObservationalLearner } from './social/learner';
import raw from './social/demo.json?raw';

const names = ['S1 · Quan sát', 'S1 · Tự học', 'Q1 · 7.500', 'Phản xạ'];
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
  const model = await PolicyValidator.load(
    await (await fetch(import.meta.env.BASE_URL + 'models/q1.json')).text(),
  );
  const { tables } = JSON.parse(raw) as { tables: Table[] };
  document.body.classList.add('watching', 'ecosystem');
  canvas.setAttribute('aria-label', 'Khu rừng với bốn NPC, hươu và thỏ');
  document.querySelector('header')!.innerHTML =
    '<small>ORIGINS / 04</small><h1>Hệ sinh thái</h1><span>Đồ họa tạm thời</span><a class="watch" href="./">← Khám phá</a>';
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
  const env = new MultiAgentEnvironment(460000000, {
    humans: 4,
    animals: 4,
    horizon: 180,
  });
  let view = env.view();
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
  let paused = false,
    follow = false,
    selected = 0,
    last = 0;
  function controllers() {
    return [
      ...tables.map((table, i) => {
        const agent = new ObservationalLearner(table),
          rng = random(91 + i);
        return (id: string) => agent.choose(env.observe(id), rng, 0.05);
      }),
      ...(['trained', 'reflex'] as const).map((method, i) => {
        const policy = controller(method, model.table, 500 + i);
        return (id: string) => policy.act(env.observe(id));
      }),
    ];
  }
  let policies = controllers();
  function report() {
    const p = env.observe('a' + selected).physiology;
    const pct = (n: number) => Math.round(n * 100) + '%';
    el('step').textContent =
      `${names[selected]} · ${env.round} / 180 · ${view.bodies[selected].health > 0 ? verbs[view.bodies[selected].action as Choice] : 'Kiệt sức'}`;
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
    selected = Number(select.value);
    report();
  };
  el('follow').onclick = () => {
    follow = !follow;
    el('follow').setAttribute('aria-pressed', String(follow));
    resize();
  };
  function pause(value: boolean) {
    paused = value;
    el('pause').textContent = paused ? '▶' : 'Ⅱ';
    el('pause').setAttribute('aria-label', paused ? 'Tiếp tục' : 'Tạm dừng');
  }
  el('pause').onclick = () => pause(!paused);
  function reset() {
    env.reset(460000000);
    policies = controllers();
    view = env.view();
    view.bodies.forEach((b, i) => bodies[i].position.set(b.x, 0, -b.y));
    last = performance.now();
    pause(false);
    report();
  }
  el('reset').onclick = reset;
  reset();
  function frame(time: number) {
    if (!paused && time - last > 360) {
      const actions: Record<string, Choice> = {};
      const active = env.getActiveAgents();
      if (active.length) {
        for (const id of active) {
          const policy = policies[Number(id.slice(1))];
          if (policy) actions[id] = policy(id);
        }
        env.step(actions);
        view = env.view();
        report();
      } else pause(true);
      last = time;
    }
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
