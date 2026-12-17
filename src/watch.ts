import * as T from 'three';
import { explorer } from './glade';
import { PolicyValidator } from './rl/checkpoint';
import { controller, type Method } from './rl/evaluator';
import { Survival } from './simulation/survival';
import type { Choice } from './rl/policy';

const labels: Record<Choice, string> = {
  move: 'Tiến',
  left: 'Rẽ trái',
  right: 'Rẽ phải',
  consume: 'Ăn',
  drink: 'Uống',
  interact: 'Chạm',
  rest: 'Nghỉ',
  stop: 'Đứng',
  retreat: 'Lùi',
};
export async function watch(
  canvas: HTMLCanvasElement,
  context: WebGL2RenderingContext,
) {
  const response = await fetch(import.meta.env.BASE_URL + 'models/q1.json');
  const model = await PolicyValidator.load(await response.text());
  document.body.classList.add('watching');
  document.querySelector('header')!.innerHTML =
    `<small>ORIGINS / 03 · Q1 · ${model.episode}</small><h1>Quan sát NPC</h1><span>Đồ họa tạm thời</span><a class="watch" href="./">← Khám phá</a>`;
  document.querySelector('nav')!.innerHTML =
    `<select aria-label="Chiến lược"><option value="trained">Đã học · Q1</option><option value="reflex">Phản xạ</option><option value="random">Ngẫu nhiên</option></select><button id="restart" aria-label="Chạy lại">↺</button><button id="next">Cảnh khác</button>`;
  const footer = document.querySelector('footer')!;
  footer.innerHTML = '<div id="step"></div><div id="vitals"></div>';
  const select = document.querySelector('select')!;
  const renderer = new T.WebGLRenderer({ canvas, context });
  const { scene, player, legs } = explorer(new T.Scene());
  player.scale.setScalar(0.54);
  const sun = new T.DirectionalLight(0xffefd4, 2);
  sun.position.set(-5, 9, 4);
  scene.add(sun, new T.HemisphereLight(0xfffaff, 0x899970, 1.9));
  scene.background = new T.Color(0xacc769);
  const camera = new T.OrthographicCamera(-6, 6, 6, -6, 0.1, 100);
  const resize = () => {
    const aspect = innerWidth / innerHeight;
    camera.right = Math.max(4.5, 5.6 * aspect);
    camera.left = -camera.right;
    camera.top = camera.right / aspect;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight, false);
  };
  resize();
  window.addEventListener('resize', resize);
  const marker = new T.Mesh(
    new T.ConeGeometry(0.15, 0.28, 3),
    new T.MeshBasicMaterial({ color: 0xfff6b3 }),
  );
  marker.rotation.x = -Math.PI / 2;
  marker.position.set(0, 0.15, -0.84);
  player.add(marker);
  const disk = new T.CircleGeometry(1, 24).rotateX(-Math.PI / 2);
  const stone = new T.DodecahedronGeometry(1);
  const mats = [0x747c70, 0x35853e, 0x159dc2, 0xe64226, 0x83a148, 0xffdb74].map(
    (color) => new T.MeshLambertMaterial({ color }),
  );
  function shape(
    group: T.Group,
    geo: T.BufferGeometry,
    i: number,
    x: number,
    h: number,
    z: number,
    r: number,
  ) {
    const mesh = new T.Mesh(geo, mats[i]);
    mesh.position.set(x, h, z);
    mesh.scale.setScalar(r);
    group.add(mesh);
  }
  // Decorative low grass outside the sensory model.
  const grass = new T.InstancedMesh(
    new T.ConeGeometry(0.032, 0.15, 4),
    mats[4],
    1800,
  );
  const transform = new T.Matrix4();
  for (let i = 0; i < grass.count; i++) {
    const a = i * 2.39996,
      r = Math.sqrt(i) * 0.27;
    grass.setMatrixAt(
      i,
      transform.makeTranslation(r * Math.cos(a), 0.04, r * Math.sin(a)),
    );
  }
  scene.add(grass);
  const sector = new T.Mesh(
    new T.CircleGeometry(3, 36, 0.175 * Math.PI, 0.65 * Math.PI).rotateX(
      -Math.PI / 2,
    ),
    new T.MeshBasicMaterial({
      color: 0xffffd6,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    }),
  );
  sector.position.y = 0.02;
  scene.add(sector);
  const items = new T.Group();
  scene.add(items);
  let seed = 300000000;
  let env: Survival, policy: ReturnType<typeof controller>;
  function drawObjects() {
    items.clear();
    for (const { x, y, hue, radius: r } of env.view().objects) {
      const i = hue < 0.2 ? 0 : hue < 0.5 ? 1 : 2;
      shape(items, disk, 4, x + 0.05, 0, -y + 0.06, r * 1.1);
      shape(items, i === 2 ? disk : stone, i, x, i === 2 ? 0.01 : 0.2, -y, r);
      if (i === 1)
        for (let k = 0; k < 5; k++)
          shape(
            items,
            stone,
            3,
            x + 0.24 * Math.cos(k * 1.26),
            0.54,
            -y + 0.24 * Math.sin(k * 1.26),
            0.095,
          );
      if (i === 2) shape(items, disk, 5, x - 0.18, 0.02, -y, 0.085);
    }
  }
  let last = 0,
    phase = 0,
    view: ReturnType<Survival['view']>;
  function display(action?: Choice) {
    const p = env.observe().physiology;
    const pct = (n: number) => Math.round(n * 100) + '%';
    const status = {
      success: 'Hoàn thành',
      failure: 'Kiệt sức',
      limit: 'Hết giờ',
      running: action ? labels[action] : 'Sẵn sàng',
    };
    document.getElementById('step')!.textContent =
      `Cảnh ${seed - 299999999} · ${env.observe().tick} t · ${status[env.outcome]}`;
    document.getElementById('vitals')!.textContent =
      `Đói ${pct(p.hunger)} · Khát ${pct(p.thirst)} · Máu ${pct(p.health)} · Sức ${pct(p.energy)}`;
  }
  function reset() {
    env = new Survival(seed, 'both');
    policy = controller(select.value as Method, model.table, seed);
    view = env.view();
    player.position.set(view.x, 0, -view.y);
    last = performance.now();
    display();
    drawObjects();
  }
  select.onchange = reset;
  document.getElementById('restart')!.onclick = reset;
  document.getElementById('next')!.onclick = () => {
    seed++;
    reset();
  };
  reset();
  function frame(time: number) {
    if (time - last > 480 && env.outcome === 'running') {
      const action = policy.act(env.observe());
      env.step(action);
      view = env.view();
      display(action);
      last = time;
      if (action === 'consume' || action === 'drink') drawObjects();
    }
    const v = view;
    const moving =
      Math.hypot(player.position.x - v.x, player.position.z + v.y) > 0.03;
    player.position.x += (v.x - player.position.x) * 0.18;
    player.position.z += (-v.y - player.position.z) * 0.18;
    player.rotation.y = v.angle - Math.PI / 2;
    sector.position.set(player.position.x, 0.02, player.position.z);
    sector.rotation.y = player.rotation.y;
    phase += 0.35;
    legs[0].rotation.x = -(legs[1].rotation.x = moving
      ? Math.sin(phase) * 0.6
      : 0);
    const x = Math.sign(v.x) * Math.max(0, Math.abs(v.x) - 3),
      z = -Math.sign(v.y) * Math.max(0, Math.abs(v.y) - 3);
    camera.position.set(x, 12, z + 7);
    camera.lookAt(x, 0, z);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
