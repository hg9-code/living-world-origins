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
  'humanoid-01': 'Nhân vật',
};

function dispose(object: T.Object3D) {
  const materials = new Set<T.Material>(),
    textures = new Set<T.Texture>();
  object.traverse((node) => {
    if (node instanceof T.Mesh || node instanceof T.LineSegments) {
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
  <fieldset><legend>Lớp kiểm tra</legend>
  <label><input id="wire" type="checkbox"> Lưới tam giác</label>
  <label><input id="rig" type="checkbox"> Bộ xương</label>
  <label><input id="collision" type="checkbox"> Va chạm</label>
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
    proxy: T.Object3D | undefined;
  let mixer: T.AnimationMixer | undefined,
    clips: T.AnimationClip[] = [],
    serial = 0;
  let action: T.AnimationAction | undefined;
  function overlays() {
    if (skeleton) skeleton.visible = checkbox('rig').checked;
    if (proxy) proxy.visible = checkbox('collision').checked;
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
    action?.stop();
    action = undefined;
    const next = clips.find((candidate) => candidate.name === clip.value);
    if (next && mixer) action = mixer.clipAction(next).reset().play();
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
      for (const helper of [skeleton, proxy])
        if (helper) {
          scene.remove(helper);
          dispose(helper);
        }
      const previousClip = reset ? '' : clip.value;
      action = undefined;
      model = next.scene;
      scene.add(model);
      const bounds = new T.Box3().setFromObject(model);
      const center = bounds.getCenter(new T.Vector3());
      const size = bounds.getSize(new T.Vector3()).length();
      if (reset || !orbit.target.lengthSq()) {
        orbit.target.copy(center);
        camera.position
          .copy(center)
          .add(new T.Vector3(0.84, 0.46, 1.18).multiplyScalar(size));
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
      for (const helper of [skeleton, proxy]) if (helper) scene.add(helper);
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
  for (const name of ['rig', 'collision', 'wire'])
    checkbox(name).onchange = overlays;
  let last = 0;
  renderer.setAnimationLoop((time) => {
    mixer?.update(Math.min(0.05, (time - (last || time)) / 1000));
    last = time;
    orbit.update();
    renderer.render(scene, camera);
  });
  await load(true);
}
