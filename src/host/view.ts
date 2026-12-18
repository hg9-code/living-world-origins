import { HabitatGlobe } from '../biosphere/globe';
import '../planet/planet.css';
import { render } from '../planet/render';
import { SphericalWorld } from '../planet/geometry';
import { ClientReconnectionManager } from './client';
export async function watchHost() {
  const uri = new URL(
    new URLSearchParams(location.search).get('host') || 'http://127.0.0.1:8790',
  );
  if (!['http:', 'https:'].includes(uri.protocol)) throw Error('Host URL');
  document.body.className = 'planet';
  document.body.innerHTML = `<article><section class="space"><canvas aria-label="Planet"></canvas><div class="top"><a href="./">← Origins</a><h1>Meridian</h1><small>10 / Live observer</small></div></section><section class="desk"><h2>Committed world</h2><p id="notice" role="status">Connecting…</p><select aria-label="NPC"></select><button>Follow</button><pre></pre><a href="?planet">Open offline planet</a></section></article>`;
  const client = new ClientReconnectionManager(),
    select = document.querySelector('select')!,
    notice = document.querySelector('#notice')!;
  let screen: ReturnType<typeof render> | undefined;
  document.querySelector('button')!.onclick = () => screen?.follow();
  async function update() {
    try {
      const r = await fetch(uri.origin + '/state', {
        cache: 'no-store',
        signal: AbortSignal.timeout(2500),
        credentials: 'omit',
        redirect: 'error',
      });
      if (!r.ok) throw Error();
      client.accept(await r.json());
      const f = client.current!;
      for (const opt of [...select.options])
        if (!f.regions.some((r) => r.actors.some((a) => a.id === opt.value)))
          opt.remove();
      for (const a of f.regions.flatMap((x) => x.actors))
        if (![...select.options].some((o) => o.value === a.id))
          select.add(new Option(a.id));
      screen ??= render(
        document.querySelector('canvas')!,
        f.ecology
          ? new HabitatGlobe(f.radius, f.seed, f.world)
          : new SphericalWorld(f.radius, f.seed),
        () => client.current!.regions,
        () => select.value,
      );
      notice.textContent =
        'Tick ' +
        f.regions[0].tick +
        ' · term ' +
        f.term +
        ' · ' +
        (f.leader ?? 'fenced') +
        (f.paused ? ' · paused' : '');
      document.querySelector('pre')!.textContent =
        'Living ' +
        f.census.alive +
        ' · Plants ' +
        f.census.plants +
        ' · Water ' +
        f.census.water +
        (f.ecology
          ? '\nGeneration ' +
            f.ecology.generation +
            ' · Births ' +
            f.ecology.births +
            ' · Deaths ' +
            f.ecology.deaths
          : '') +
        '\n\n' +
        f.regions
          .map(
            (r, i) =>
              r.id +
              ' · ' +
              f.seasons[i] +
              ' · ' +
              r.ambient.toFixed(1) +
              ' °C · stock ' +
              r.stock.join('/') +
              '\n' +
              r.actors.map((a) => a.id + ' / ' + a.action).join('\n'),
          )
          .join('\n\n');
    } catch {
      notice.textContent = 'Disconnected · retrying same world…';
    }
    setTimeout(update, 500);
  }
  await update();
}
