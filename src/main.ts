import { requireWebCrypto } from './webcrypto';
import './style.css';

const canvas = document.querySelector('canvas')!;
const element = (id: string) => document.getElementById(id)!;
const guide = element('guide');
element('help').onclick = () => {
  guide.hidden = !guide.hidden;
  element('help').setAttribute('aria-expanded', String(!guide.hidden));
};

async function start() {
  const query = new URLSearchParams(location.search);
  // Phase 12A.3-H1-P2P: the browser P2P world (GitHub Pages).
  if (query.has('p2p')) return (await import('./p2p/page')).openWorld();
  if (query.has('3D_ASSET_VIEWER') || query.has('PHASE_12A_ASSET_LIBRARY_DEMO'))
    return (await import('./assets/viewer')).viewer();
  // M2R.1 LAN observers (npm run demo:lan): read-only, no Web Crypto needed.
  if (query.has('demo') || query.has('PHASE_12A_LAN_3D_DEMO'))
    return (await import('./host/lan')).lanDemo(query.get('demo'));
  if (
    [
      'PHASE_11_ECOSYSTEM_DEMO',
      'PHASE_12A1_PLANET_DEMO',
      'PHASE_12A1R_REALISTIC_PLANET_DEMO',
      'COGNITIVE_LEARNING_DEMO',
      'planet',
      'SPHERICAL_PLANET_DEMO',
      'peers',
      'ecosystem',
      'npc',
    ].some((key) => query.has(key))
  )
    requireWebCrypto();
  if (query.has('PHASE_12A1R_REALISTIC_PLANET_DEMO'))
    return (await import('./biosphere/embodied-demo')).demo(true);
  if (query.has('PHASE_12A1_PLANET_DEMO'))
    return (await import('./biosphere/embodied-demo')).demo();
  if (query.has('PHASE_11_ECOSYSTEM_DEMO'))
    return (await import('./biosphere/demo')).demo();
  if (query.has('host')) return (await import('./host/view')).watchHost();
  if (
    query.has('COGNITIVE_LEARNING_DEMO') ||
    query.has('planet') ||
    query.has('SPHERICAL_PLANET_DEMO')
  )
    return (await import('./planet/page')).planet();
  if (query.has('peers')) return (await import('./peer/page')).openLab();
  const context = canvas.getContext('webgl2', {
    antialias: true,
    powerPreference: 'low-power',
  });
  if (!context) throw new Error('WebGL 2 unavailable');
  if (query.has('ecosystem')) {
    const { ecosystem } = await import('./ecosystem');
    return ecosystem(canvas, context);
  }
  if (query.has('npc')) {
    const { watch } = await import('./watch');
    return watch(canvas, context);
  }
  const { explore } = await import('./explore');
  explore(canvas, context);
}

start().catch((error) => {
  const assetStatus = document.querySelector('#asset-status');
  if (assetStatus) {
    assetStatus.textContent =
      'Không thể khởi tạo khung xem GLB. Kiểm tra WebGL 2. ' + String(error);
    return;
  }
  if (document.body.classList.contains('planet')) {
    element('notice').textContent =
      'Startup failed. Check WebGL 2, secure context, model and IndexedDB access.';
    return;
  }
  if (document.body.classList.contains('lab')) {
    document.getElementById('log')!.textContent =
      'Startup failed. Check local model assets and browser support.';
    return;
  }
  console.warn(error);
  if (error instanceof Error && error.message.includes('Web Crypto:'))
    element('error').textContent = error.message;
  else if (
    new URLSearchParams(location.search).has('ecosystem') &&
    error instanceof Error &&
    error.message !== 'WebGL 2 unavailable'
  )
    element('error').textContent =
      'Khởi tạo mô phỏng thất bại. Kiểm tra worker và tệp mô hình Q1. ' +
      error.message;
  document.body.classList.add('unavailable');
  element('error').hidden = false;
});
