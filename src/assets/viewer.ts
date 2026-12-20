import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assetRoot, type Asset, type Lod } from './catalog';
import './viewer.css';

const names: Record<string, string> = {
  'pine-01': 'Thông · tán thưa',
  'pine-02': 'Thông · trưởng thành',
  'oak-01': 'Sồi · tán rộng',
  'oak-02': 'Sồi · trưởng thành',
  'stone-01': 'Đá cuội',
  'boulder-01': 'Tảng đá',
  'talus-01': 'Cụm đá sạt',
  'cliff-01': 'Vách đá',
  'grass-01': 'Cụm cỏ A',
  'grass-02': 'Cụm cỏ B',
  'shrub-01': 'Bụi cây',
  'broadleaf-01': 'Cây lá rộng',
  'berry-01': 'Bụi quả',
  'log-01': 'Thân cây đổ',
  'branch-01': 'Cành gãy',
  'flower-01': 'Hoa núi · vàng',
  'flower-02': 'Hoa núi · tím',
  'alpine-shrub-01': 'Bụi núi lùn',
  'cushion-01': 'Cây đệm thấp',
  'tussock-01': 'Cụm cỏ núi',
  'humanoid-01': 'Nhân vật',
};

function dispose(object: T.Object3D) {
  const materials = new Set<T.Material>(),
    textures = new Set<T.Texture>();
  object.traverse((node) => {
    if (node instanceof T.Mesh || node instanceof T.Line) {
      node.geometry.dispose();
      for (const material of Array.isArray(node.material)
        ? node.material
        : [node.material])
        materials.add(material);
    }
    if (node instanceof T.SkinnedMesh) node.skeleton.dispose();
  });
  for (const material of materials) {
    for (const value of Object.values(material))
      if (value instanceof T.Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
    if (
      typeof ImageBitmap !== 'undefined' &&
      texture.source.data instanceof ImageBitmap
    )
      texture.source.data.close();
  }
}

export async function viewer() {
  const response = await fetch(assetRoot + 'catalog.json');
  if (!response.ok) throw Error('Không tải được danh mục tài sản');
  const { assets }: { assets: Asset[] } = await response.json();
  document.body.className = 'asset-viewer';
  document.body.innerHTML = `<main class="asset-shell">
  <header class="asset-header"><a href="./">Living World: Origins</a><h1>Thư viện mô hình 3D</h1></header>
  <div class="asset-layout"><section class="asset-stage" aria-label="Khung xem mô hình">
  <canvas aria-label="Mô hình GLB 3D"></canvas><p role="status" id="asset-status">Đang tải…</p>
  </section><section class="asset-inspector" aria-label="Thông số mô hình">
  <label>Mô hình <select id="asset"></select></label><div class="asset-row">
  <label>Mức chi tiết <select id="lod"><option value="high">Cao</option><option value="medium">Vừa</option><option value="low">Thấp</option></select></label>
  <label>Ánh sáng <select id="light"><option value="studio">Studio</option><option value="sun">Ánh nắng</option><option value="evening">Chạng vạng</option></select></label></div>
  <label>Chuyển động <select id="clip"></select></label>
  <div class="asset-row"><button type="button" id="clip-pause">Tạm dừng</button>
  <label>Tốc độ <select id="clip-speed"><option value=".25">0.25×</option><option value=".5">0.5×</option><option selected value="1">1×</option><option value="1.5">1.5×</option></select></label></div>
  <label>Vị trí clip <input id="clip-time" type="range" min="0" max="1" step=".001" value="0"> <output id="clip-elapsed"></output></label>
  <label><input id="observe-overlay" type="checkbox"> Quan sát khi bám</label>
  <fieldset><legend>Lớp kiểm tra</legend>
  <label><input id="wire" type="checkbox"> Lưới tam giác</label>
  <label><input id="rig" type="checkbox"> Bộ xương</label>
  <label><input id="collision" type="checkbox"> Va chạm</label>
  <label><input id="anchors" type="checkbox"> Điểm tiếp xúc đề xuất</label>
  </fieldset><dl id="asset-details"></dl><details><summary>JSON metadata</summary><pre id="metadata"></pre></details>
  </section></div></main>`;
  const select = (id: string) =>
    document.querySelector<HTMLSelectElement>('#' + id)!;
  const checkbox = (id: string) =>
    document.querySelector<HTMLInputElement>('#' + id)!;
  const status = document.querySelector('#asset-status')!;
  const canvas = document.querySelector('canvas')!;
  const assetSelect = select('asset'),
    lod = select('lod'),
    clip = select('clip'),
    light = select('light');
  for (const asset of assets)
    assetSelect.add(new Option(names[asset.id] ?? asset.id, asset.id));
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new T.Scene();
  scene.background = new T.Color('#142322');
  const camera = new T.PerspectiveCamera(42, 1, 0.01, 100);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enableDamping = true;
  const hemi = new T.HemisphereLight(0xfff5dc, 0x709a98, 2.1);
  const key = new T.DirectionalLight(0xffebcc, 3.8);
  const fill = new T.DirectionalLight(0xa6c8ff, 1.9);
  key.position.set(5, 8, 7);
  fill.position.set(-5, 3, -4);
  const floor = new T.GridHelper(40, 40, 0x617873, 0x344845);
  floor.position.y = -0.018;
  scene.add(hemi, key, fill, floor);
  const loader = new GLTFLoader();
  let model: T.Object3D | undefined,
    skeleton: T.SkeletonHelper | undefined,
    proxy: T.Object3D | undefined,
    anchors: T.Group | undefined;
  let mixer: T.AnimationMixer | undefined,
    clips: T.AnimationClip[] = [],
    serial = 0;
  let action: T.AnimationAction | undefined,
    observation: T.AnimationAction | undefined;
  let paused = false;
  const speed = select('clip-speed');
  const pause = document.querySelector<HTMLButtonElement>('#clip-pause')!;
  const timeline = checkbox('clip-time');
  const elapsed = document.querySelector('#clip-elapsed')!;
  const layers = new Map<string, T.AnimationClip>();
  const mountable = /^(CLIMB_|HANG$|DESCEND$)/;
  function setPaused(value: boolean) {
    paused = value;
    pause.textContent = paused ? 'Phát' : 'Tạm dừng';
  }
  function showTime() {
    const duration = action?.getClip().duration ?? 0;
    timeline.disabled = duration === 0;
    timeline.value = String(duration ? action!.time / duration : 0);
    elapsed.textContent = duration
      ? action!.time.toFixed(2) + ' / ' + duration.toFixed(2) + ' s'
      : '';
  }
  timeline.oninput = () => {
    if (!action || !mixer) return;
    setPaused(true);
    action.time =
      Number(timeline.value) * Math.max(0, action.getClip().duration - 0.00001);
    if (observation)
      observation.time = action.time % observation.getClip().duration;
    mixer.update(0);
    showTime();
  };
  pause.onclick = () => setPaused(!paused);
  function overlays() {
    if (skeleton) skeleton.visible = checkbox('rig').checked;
    if (proxy) proxy.visible = checkbox('collision').checked;
    if (anchors) anchors.visible = checkbox('anchors').checked;
    model?.traverse((node) => {
      if (node instanceof T.Mesh)
        for (const mat of Array.isArray(node.material)
          ? node.material
          : [node.material])
          if (mat instanceof T.MeshStandardMaterial)
            mat.wireframe = checkbox('wire').checked;
    });
  }
  function previewClip() {
    const previous = action;
    observation?.stop();
    observation = undefined;
    const base = clips.find((candidate) => candidate.name === clip.value);
    const overlay = checkbox('observe-overlay');
    overlay.disabled = !base || !mountable.test(base.name);
    pause.disabled = !base;
    speed.disabled = !base;
    if (!base || !mixer) {
      mixer?.stopAllAction();
      action = undefined;
      showTime();
      return;
    }
    let next = base;
    if (overlay.checked && !overlay.disabled) {
      const look = clips.find((entry) => entry.name === 'OBSERVE');
      if (look && !layers.size)
        layers.set(
          'head',
          new T.AnimationClip(
            'Head scan',
            look.duration,
            look.tracks.filter((track) => track.name.startsWith('head.')),
          ),
        );
      const head = layers.get('head');
      if (head?.tracks.length) {
        if (!layers.has(base.name))
          layers.set(
            base.name,
            new T.AnimationClip(
              base.name + ' body',
              base.duration,
              base.tracks.filter((track) => !track.name.startsWith('head.')),
            ),
          );
        next = layers.get(base.name)!;
        observation = mixer.clipAction(head).reset().play();
      }
    }
    action = mixer.clipAction(next);
    if (paused || previous === action) {
      for (const entry of [...clips, ...layers.values()])
        if (entry !== next && entry !== observation?.getClip())
          mixer.existingAction(entry)?.stop();
    }
    action.reset().setEffectiveWeight(1).play();
    if (previous && previous !== action && !paused)
      action.crossFadeFrom(previous, 0.22, false);
    mixer.update(0);
    showTime();
  }
  function anchorShape(asset: Asset) {
    const group = new T.Group();
    for (const entry of asset.interaction.surfaceCandidates ?? []) {
      const color =
        entry.kind === 'handhold'
          ? 0x64e2fa
          : entry.kind === 'foot-support'
            ? 0xe7d679
            : 0xff956b;
      const pin = new T.ArrowHelper(
        new T.Vector3(...entry.normal),
        new T.Vector3(...entry.position),
        0.16,
        color,
        0.055,
        0.04,
      );
      // The visible marker uses unique geometry and material so disposing it is local.
      pin.line.geometry = pin.line.geometry.clone();
      pin.cone.geometry = pin.cone.geometry.clone();
      group.add(pin);
    }
    return group;
  }
  function collisionShape(asset: Asset, bounds: T.Box3) {
    const shape = asset.collision;
    if (!shape) return;
    if (shape.shape === 'bounds')
      return new T.Box3Helper(
        bounds.clone().expandByScalar(shape.padding),
        0xffcf7c,
      );
    const from = new T.Vector3(...shape.from),
      to = new T.Vector3(...shape.to);
    const delta = to.clone().sub(from);
    const shell = new T.Mesh(
      new T.CapsuleGeometry(shape.radius, delta.length(), 5, 12),
      new T.MeshBasicMaterial({
        wireframe: true,
        color: 0xffcf7c,
        transparent: true,
        opacity: 0.65,
      }),
    );
    shell.position.copy(from).lerp(to, 0.5);
    shell.quaternion.setFromUnitVectors(
      new T.Vector3(0, 1, 0),
      delta.normalize(),
    );
    return shell;
  }
  function describe(asset: Asset, level: Lod) {
    const data = asset.lod[level];
    const details = document.querySelector('#asset-details')!;
    details.replaceChildren();
    for (const [label, value] of [
      ['ID', asset.id],
      [
        'Kích thước',
        data.dimensions.map((x) => x.toFixed(2)).join(' × ') + ' m',
      ],
      ['Tam giác', data.triangles.toLocaleString('vi')],
      ['Dung lượng GLB', (data.bytes / 1024).toFixed(1) + ' KiB'],
      ['Vật liệu', asset.materials.join(', ')],
      ['Va chạm', asset.collision?.shape ?? 'Trang trí'],
      ['Giấy phép', asset.license],
    ]) {
      const dt = document.createElement('dt'),
        dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      details.append(dt, dd);
    }
    document.querySelector('#metadata')!.textContent = JSON.stringify(
      asset,
      null,
      2,
    );
  }
  async function load(reset: boolean) {
    const request = ++serial;
    const asset = assets.find((item) => item.id === assetSelect.value)!;
    const level = lod.value as Lod;
    status.textContent = 'Đang tải ' + names[asset.id] + '…';
    try {
      const next = await loader.loadAsync(assetRoot + asset.lod[level].file);
      if (request !== serial) {
        dispose(next.scene);
        return;
      }
      if (model) {
        mixer?.stopAllAction();
        mixer?.uncacheRoot(model);
        scene.remove(model);
        dispose(model);
      }
      for (const helper of [skeleton, proxy, anchors])
        if (helper) {
          scene.remove(helper);
          dispose(helper);
        }
      const previousClip = reset ? '' : clip.value;
      action = undefined;
      observation = undefined;
      layers.clear();
      if (reset) setPaused(false);
      model = next.scene;
      scene.add(model);
      const bounds = new T.Box3().setFromObject(model);
      const center = bounds.getCenter(new T.Vector3());
      const size = bounds.getSize(new T.Vector3()).length();
      if (reset || !orbit.target.lengthSq()) {
        orbit.target.copy(center);
        camera.position
          .copy(center)
          .add(
            new T.Vector3(0.84, 0.46, 1.18).multiplyScalar(
              size * (next.animations.length ? 1.18 : 1),
            ),
          );
        camera.near = Math.max(0.001, size / 250);
        camera.far = Math.max(60, size * 30);
        camera.updateProjectionMatrix();
        orbit.minDistance = size * 0.24;
        orbit.maxDistance = size * 6;
        orbit.update();
      }
      skeleton = next.animations.length
        ? new T.SkeletonHelper(model)
        : undefined;
      proxy = collisionShape(asset, bounds);
      anchors = anchorShape(asset);
      checkbox('anchors').disabled = !anchors.children.length;
      for (const helper of [skeleton, proxy, anchors])
        if (helper) scene.add(helper);
      clips = next.animations;
      mixer = new T.AnimationMixer(model);
      clip.replaceChildren(new Option('Tư thế gốc', ''));
      for (const entry of clips) clip.add(new Option(entry.name));
      clip.disabled = !clips.length;
      checkbox('rig').disabled = !skeleton;
      checkbox('collision').disabled = !proxy;
      if (clips.some((candidate) => candidate.name === previousClip))
        clip.value = previousClip;
      describe(asset, level);
      overlays();
      previewClip();
      status.textContent = names[asset.id] + ' · ' + level.toUpperCase();
    } catch (error) {
      if (request === serial)
        status.textContent = 'Lỗi tải GLB · ' + String(error);
    }
  }
  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  });
  resize.observe(canvas);
  light.onchange = () => {
    key.color.set(light.value === 'evening' ? 0xffa76d : 0xffebcc);
    key.intensity =
      light.value === 'sun' ? 5.4 : light.value === 'evening' ? 1.5 : 3.8;
    hemi.intensity = light.value === 'evening' ? 0.85 : 2.1;
  };
  assetSelect.onchange = () => void load(true);
  lod.onchange = () => void load(false);
  clip.onchange = previewClip;
  checkbox('observe-overlay').onchange = previewClip;
  for (const name of ['rig', 'collision', 'wire', 'anchors'])
    checkbox(name).onchange = overlays;
  let last = 0;
  renderer.setAnimationLoop((time) => {
    if (!paused)
      mixer?.update(
        Math.min(0.1, (time - (last || time)) / 1000) * Number(speed.value),
      );
    if (action && !paused) showTime();
    last = time;
    orbit.update();
    renderer.render(scene, camera);
  });
  await load(true);
}
