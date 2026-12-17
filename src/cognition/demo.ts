import type { Actor } from '../planet/simulation';
import {
  PlanetStore,
  RegionSnapshotManager,
  type Journal,
} from '../planet/state';
import { exploration } from './learning';
import { confidence } from './memory';
export const controls = `<section class="mind"><small>09 / Private observer</small>
<pre id="thought"></pre><details><summary>Inspect memory</summary><pre id="records"></pre></details>
<button>Run learning experiment</button><button>Reset experiment</button>
<pre id="study" role="status"></pre>
<button>Save checkpoint</button><button>Restore checkpoint</button>
<details><summary>Private checkpoint file</summary>Includes all private memories. Import only trusted files into a fresh session.
<button>Export checkpoint</button><label>Import checkpoint <input type="file" id="importMind" accept=".json"></label></details></section>`;
export function inspect(a: Actor | undefined, t: number) {
  const m = a?.brain;
  document.getElementById('thought')!.textContent =
    a && m
      ? [
          a.id + ' · Q1 / ' + a.policy.slice(0, 8) + ' · v' + m.schema,
          m.goal + ' → ' + m.strategy + ' → ' + a.action,
          'Hunger ' +
            a.vitals.hunger.toFixed(2) +
            ' · Thirst ' +
            a.vitals.thirst.toFixed(2),
          'Sight ' + (m.cue < 0 ? '—' : m.cue) + ' · Signals ' + m.observations,
          'Relief ' +
            m.wins +
            '/' +
            m.attempts +
            ' · Explore ' +
            Math.round(exploration(m) * 100) +
            '%',
          'Sites ' +
            m.links.filter((x) => x.place).length +
            ' · Plans ' +
            m.plans,
          ...m.links.map(
            (x) =>
              x.kind +
              ' ' +
              x.cue +
              ' / ' +
              x.skill +
              ' ' +
              Math.round(100 * confidence(x, t)) +
              '%',
          ),
          ...m.adoptions.map(
            (x) => x.method + ' · ' + x.source + ' × ' + x.count,
          ),
        ].join('\n')
      : 'Select Fern-E, Fern-F or a learning scout.';
  document.getElementById('records')!.textContent = m
    ? JSON.stringify(m, null, 2)
    : '';
}
export async function recoverManual(
  primary: Journal,
  prior: Journal = new PlanetStore('cognitive-prior'),
) {
  const manager = new RegionSnapshotManager();
  try {
    const s = await primary.load();
    await manager.restore(s);
    return { s, previous: false };
  } catch {
    const s = await prior.load();
    await manager.restore(s);
    return { s, previous: true };
  }
}
export function experiment(base: string) {
  const output = document.getElementById('study')!;
  if (output.textContent === 'Running…') return;
  output.textContent = 'Running…';
  const worker = new Worker(
    new URL('./experiment.worker.ts', import.meta.url),
    { type: 'module' },
  );
  worker.onmessage = (e) => {
    output.textContent = e.data;
    worker.terminate();
  };
  worker.onerror = () => {
    output.textContent = 'Experiment failed';
    worker.terminate();
  };
  worker.postMessage(base);
}
