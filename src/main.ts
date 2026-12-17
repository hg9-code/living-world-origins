import './style.css';

const canvas = document.querySelector('canvas')!;
const element = (id: string) => document.getElementById(id)!;
const guide = element('guide');
element('help').onclick = () => {
  guide.hidden = !guide.hidden;
  element('help').setAttribute('aria-expanded', String(!guide.hidden));
};

async function start() {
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
  console.warn(error);
  document.body.classList.add('unavailable');
  element('error').hidden = false;
});
