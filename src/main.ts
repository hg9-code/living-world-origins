import './style.css';

const canvas = document.querySelector('canvas')!;
const element = (id: string) => document.getElementById(id)!;
const guide = element('guide');
element('help').onclick = () => {
  guide.hidden = !guide.hidden;
  element('help').setAttribute('aria-expanded', String(!guide.hidden));
};

async function start() {
  if (new URLSearchParams(location.search).has('PHASE_11_ECOSYSTEM_DEMO'))
    return (await import('./biosphere/demo')).demo();
  if (new URLSearchParams(location.search).has('host'))
    return (await import('./host/view')).watchHost();
  if (
    new URLSearchParams(location.search).has('COGNITIVE_LEARNING_DEMO') ||
    new URLSearchParams(location.search).has('planet') ||
    new URLSearchParams(location.search).has('SPHERICAL_PLANET_DEMO')
  )
    return (await import('./planet/page')).planet();
  if (new URLSearchParams(location.search).has('peers'))
    return (await import('./peer/page')).openLab();
  const context = canvas.getContext('webgl2', {
    antialias: true,
    powerPreference: 'low-power',
  });
  if (!context) throw new Error('WebGL 2 unavailable');
  if (new URLSearchParams(location.search).has('ecosystem')) {
    const { ecosystem } = await import('./ecosystem');
    return ecosystem(canvas, context);
  }
  if (new URLSearchParams(location.search).has('npc')) {
    const { watch } = await import('./watch');
    return watch(canvas, context);
  }
  const { explore } = await import('./explore');
  explore(canvas, context);
}

start().catch((error) => {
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
  document.body.classList.add('unavailable');
  element('error').hidden = false;
});
