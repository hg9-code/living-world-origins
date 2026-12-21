import '../planet/planet.css';
import { engine } from '../host/engine';
import { render } from '../planet/render';
import { HabitatGlobe } from './globe';
import { authority, cellMetres, models, scales } from './authority';
import { geography, landmarks } from './geography';
import { continentViews, highlandViews, overlayLegend, overlayModes, overlayPixels, type OverlayMode } from './atlas-views';
import { habitatAt, spawnRegions } from './ecosystems';
import { landformNames } from './continents3';
import { founderSites } from './founders';
import { locate, point } from './terrain';
import { normal as normalV, tangent, type V } from '../planet/geometry';
import { faceCoordinates, treeShape, type LayerName } from './flora';
import { loadLibrary, type Library } from './library';
import { pagePlanner } from '../transport/browser-planner';
import { terrainProfiler } from './terrain-profiler';

export async function demo(exploration = false) {
  const response = await fetch(import.meta.env.BASE_URL + 'models/q1.json');
  if (!response.ok) throw Error('Không tải được mô hình Q1');
  // vessels-2 voyage searches (M2R.1): a module Web Worker; ?planner=inline
  // keeps them in main-thread time slices (the M2R behaviour, for A/B).
  const planner = pagePlanner(new URLSearchParams(location.search).get('planner'));
  const sim = await engine(await response.text(), { planner });
  // ?world=legacy|compatible|natural and ?radius=32|128|512 select the
  // authoritative world model of this local demo world (default: legacy).
  const query = new URLSearchParams(location.search);
  // Development-only terrain profiling: ?profile=terrain.
  if (query.get('profile') === 'terrain') terrainProfiler.enable();
  const rules = (query.get('world') ?? 'legacy') as keyof typeof models;
  const radius = Number(query.get('radius') ?? 32);
  if (!(rules in models) || !Object.values(scales).includes(radius as 32))
    throw Error('Unknown world or radius');
  let snapshot = await sim.create(crypto.randomUUID(), 73, true, {
    model: models[rules],
    radius,
  });
  let frame = await sim.view(snapshot);
  // founders-1 worlds (M1): the continental founders are selectable NPCs.
  const founderIdsOf = () =>
    models[rules].population
      ? founderSites(frame.seed, frame.radius, models[rules]).flatMap((s) => s.founders.map((f) => f.id))
      : [];
  document.body.className = 'planet';
  document.body.innerHTML = `<article><section class="space"><canvas aria-label="Hành tinh 3D"></canvas></section>
  <section class="desk"><a href="./">← Origins</a><h1>Hành tinh sống</h1>
  <p id="notice" role="status">Khởi tạo WebGL 2…</p>
  <label>Góc nhìn <select id="camera"><option value="planet">Hành tinh</option><option value="region">Khu vực</option>
  <option value="follow">Theo NPC</option><option value="first">Mắt NPC</option><option value="free">Tự do</option>${exploration ? '<option value="ground">Mặt đất</option>' : ''}</select></label>
  <label>NPC <select id="actor"><option>Nova</option><option>Fern-E</option><option>Fern-F</option>${founderIdsOf().map((id) => '<option>' + id + '</option>').join('')}</select></label>
  ${exploration && (rules === 'natural3' || rules === 'natural4' || rules === 'natural5' || rules === 'natural6' || rules === 'natural7' || rules === 'natural8' || rules === 'natural9' || rules === 'natural10' || rules === 'natural11') ? '<label>Lớp chẩn đoán <select id="overlay"><option value="">Không</option><option value="continents">Lục địa</option><option value="species">Phân bố loài</option><option value="spawn">Độ phù hợp spawn</option>' + (rules === 'natural4' || rules === 'natural5' || rules === 'natural6' || rules === 'natural7' || rules === 'natural8' || rules === 'natural9' || rules === 'natural10' || rules === 'natural11' ? '<option value="landforms">Địa hình cao nguyên</option>' : '') + '</select></label><p id="legend"></p>' : ''}
  ${exploration ? '<label>Địa điểm <select id="landmark"><option value="">Gần NPC</option><option value="0,5">Rừng</option><option value="2,2">Bờ sông</option><option value="11,0">Bờ biển</option><option value="-3,-2">Đèo</option></select></label>' : ''}
  <button id="run">Chạy</button><button id="step">+1 tick</button>
  <p>Kéo để xoay hành tinh. Cuộn để thu phóng. ${exploration ? 'WASD để di chuyển, Q/E để hạ hoặc nâng độ cao khi bay.' : ''}</p>${exploration ? '<details><summary>Chẩn đoán địa hình</summary><output id="metrics"></output></details>' : ''}<pre id="state"></pre></section></article>`;
  const camera = document.querySelector<HTMLSelectElement>('#camera')!;
  const actor = document.querySelector<HTMLSelectElement>('#actor')!;
  const run = document.querySelector<HTMLButtonElement>('#run')!;
  const notice = document.querySelector('#notice')!;
  const state = document.querySelector('#state')!;
  let library: Library | undefined;
  if (exploration) {
    notice.textContent = 'Đang tải thư viện GLB…';
    // Required assets: a failure is shown instead of substituting primitives.
    library = await loadLibrary();
    terrainProfiler.record('glb.load', library.loadMs);
  }
  // Landmark viewpoints of this geography: the nearest clear standing spot
  // (no trunk, rock or water within 0.9 m) in the land cell next to each
  // feature, stepping back from the feature.
  const globe = new HabitatGlobe(frame.radius, frame.seed, frame.world);
  /**
   * Clear standing spot in a cell: step back from the looked-at cell (up to
   * 3 m), then search a grid inside the stand cell. `ok` is false when no
   * authoritatively standable point exists (reported, never hidden).
   */
  const spotAt = (stand: number, look: number) => {
    const A = authority(globe),
      base = point(stand),
      away = tangent(base, point(look)).map((x) => -x) as V;
    // Prefer 3 m of clearance (no trunk right in front of the camera),
    // then the 1.5 m body clearance.
    for (const clear of [3, 1.5]) {
      for (let d = 0; d <= 3; d += 0.25) {
        const v = globe.travel({ up: base, forward: away }, d).up;
        if (A.standable(v, clear)) return { up: v, ok: true };
      }
      for (let k = 1; k <= 4; k++)
        for (let dy = -k; dy <= k; dy++)
          for (let dx = -k; dx <= k; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== k) continue;
            const v = point(stand, dx * 0.1, dy * 0.1);
            if (A.standable(v, clear)) return { up: v, ok: true };
          }
    }
    return { up: base, ok: false };
  };
  const spotOf = (stand: number, look: number) => spotAt(stand, look).up;
  const spots = () =>
    landmarks(geography(frame.seed, models[rules].geography)).map((l) => ({
      name: l.name,
      up: spotOf(l.stand, l.look),
      look: l.look,
    }));
  const screen = render(
    document.querySelector('canvas')!,
    globe,
    () => frame.regions,
    () => actor.value,
    true,
    exploration,
    library,
  );
  if (library) {
    (window as unknown as { __origins: unknown }).__origins = {
      library: { ms: library.loadMs, bytes: library.bytes, files: library.files },
      world: { model: frame.world, radius: frame.radius, version: frame.version },
      profile: () => screen.profile(),
      profileReset: () => screen.profileReset(),
      clearNear: (up: V, metres: number) => {
        const A = authority(globe);
        const f = tangent(up, [0, 1, 0]);
        for (let k = 0; k < 16; k++) {
          const t = (k * Math.PI) / 8;
          const side = globe.travel({ up, forward: f }, 0).forward;
          const heading: V = [
            side[0] * Math.cos(t) + (up[1] * side[2] - up[2] * side[1]) * Math.sin(t),
            side[1] * Math.cos(t) + (up[2] * side[0] - up[0] * side[2]) * Math.sin(t),
            side[2] * Math.cos(t) + (up[0] * side[1] - up[1] * side[0]) * Math.sin(t),
          ];
          const v = globe.travel({ up, forward: heading }, metres).up;
          if (A.standable(v, 1.5) && Math.abs(A.relief.sample(v).height - A.relief.sample(up).height) < 0.6)
            return v;
        }
        return up;
      },
      landmarks: () =>
        spots().map((l) => ({ name: l.name, stand: l.up, look: point(l.look) })),
      // continents-3 worlds (OPT.4R): continent stats, spawn regions and
      // feature viewpoints per continent; debug overlays. Host-side world
      // truth for evidence tooling, never part of any NPC observation.
      continents: () => {
        const g = geography(frame.seed, models[rules].geography);
        if (!g.atlas) return null;
        return {
          ocean: g.atlas.ocean,
          mountains: g.atlas.mountains,
          plains: g.atlas.plains,
          continents: g.atlas.continents.map((c) => ({
            id: c.id,
            centre: c.centre,
            landShare: c.landShare,
            faces: c.faces,
            mountains: c.mountains,
            forest: c.forest,
            grassland: c.grassland,
            rivers: c.rivers,
          })),
          spawn: spawnRegions(g).map((r) => ({ continent: r.continent, up: r.up, score: r.score })),
          views: continentViews(g).map((v) => {
            const spot = spotAt(v.stand, v.look);
            let look = point(v.look);
            if (v.along) {
              // Diagonal to the sea: half coast, half water.
              const sea = tangent(spot.up, look);
              const side: V = [
                spot.up[1] * sea[2] - spot.up[2] * sea[1],
                spot.up[2] * sea[0] - spot.up[0] * sea[2],
                spot.up[0] * sea[1] - spot.up[1] * sea[0],
              ];
              // The diagonal whose far side (two cells out) is land.
              const A = authority(globe);
              const land = (sign: number) => {
                const dir: V = [sea[0] + sign * side[0], sea[1] + sign * side[1], sea[2] + sign * side[2]];
                const far = globe.travel({ up: spot.up, forward: dir }, 2 * cellMetres(frame.radius)).up;
                return A.relief.sample(far).height > 0 ? 1 : 0;
              };
              const sign = land(1) >= land(-1) ? 1 : -1;
              look = [sea[0] + sign * side[0], sea[1] + sign * side[1], sea[2] + sign * side[2]];
            }
            return {
              continent: v.continent,
              name: v.name,
              stand: spot.up,
              standable: spot.ok,
              look,
              cells: [v.stand, v.look],
            };
          }),
        };
      },
      // continents-4 worlds (OPT.4R highlands): highland viewpoints with an
      // authoritatively standable spot, plus the wildlife of the current
      // frame. Evidence tooling only; never part of an NPC observation.
      highlands: () => {
        const g = geography(frame.seed, models[rules].geography);
        if (!g.atlas?.landform) return null;
        return highlandViews(g).map((v) => {
          const spot = spotAt(v.stand, v.look);
          return { ...v, standUp: spot.up, standable: spot.ok, lookUp: point(v.look) };
        });
      },
      wildlife: () =>
        frame.regions.flatMap((r) =>
          (r.wildlife ?? []).map((x) => ({ ...x, region: r.id, tick: r.tick })),
        ),
      wildlifePoses: () => screen.wildlife(),
      // founders-1 worlds (M1): founder sites per continent. Evidence
      // tooling only; never part of an NPC observation.
      founders: () =>
        models[rules].population
          ? founderSites(frame.seed, frame.radius, models[rules]).map((s) => ({
              continent: s.continent,
              face: s.face,
              up: s.up,
              plateau: s.plateau,
              landform: s.landform,
              biome: s.biome,
              slopeDeg: s.slopeDeg,
              reachable: s.reachable,
              founders: s.founders.map((f) => f.id),
            }))
          : null,
      /**
       * Placements of some layers whose base lies within `metres` of a
       * direction (evidence framing of small props such as trunks-4 alpine
       * plants). Host-side world data, never an NPC observation.
       */
      props: (up: V, metres: number, layers: LayerName[]) => {
        const f = authority(globe).flora;
        if (!f) return [];
        const c = faceCoordinates(up);
        const span = (metres * 2) / frame.radius;
        return f
          .within(c.face, c.a - span, c.a + span, c.b - span, c.b + span, layers)
          .filter((p) => globe.distance(p.up, up) <= metres)
          .map((p) => ({ id: p.id, asset: p.asset, up: p.up, height: p.height, scale: p.scale }));
      },
      /** Habitat and landform at a direction (evidence labels). */
      habitat: (up: V) => {
        const g = geography(frame.seed, models[rules].geography);
        if (!g.atlas) return null;
        const h = habitatAt(g, up);
        return {
          continent: h.continent,
          biome: h.biome,
          kind: h.kind,
          landform: g.atlas.landform ? landformNames[g.atlas.landform[locate(up)]] : null,
        };
      },
      /** Authoritative ground height (m) at a direction, for camera framing. */
      height: (up: V) => authority(globe).relief.sample(up).height,
      /**
       * Line of sight from (up, elevation) to (up, elevation): the smallest
       * margin (m) between the sight line and the terrain or a tree canopy
       * along it (negative: blocked). Camera framing only.
       */
      sight: (from: V, fromAlt: number, to: V, toAlt: number) => {
        const A = authority(globe);
        let margin = Infinity;
        for (let i = 1; i < 32; i++) {
          const t = i / 32;
          const p = normalV([
            from[0] + (to[0] - from[0]) * t,
            from[1] + (to[1] - from[1]) * t,
            from[2] + (to[2] - from[2]) * t,
          ]);
          const line = fromAlt + (toAlt - fromAlt) * t;
          let floor = Math.max(0, A.relief.sample(p).height);
          for (const o of A.flora?.obstacles(p, 3, ['tree']) ?? []) {
            const shape = treeShape[o.asset];
            if (shape && globe.distance(o.up, p) <= shape.canopy * o.scale)
              floor = Math.max(floor, o.height + shape.height * o.scale);
          }
          margin = Math.min(margin, line - floor);
        }
        return margin;
      },
      advance: async (ticks: number) => {
        for (let i = 0; i < ticks; i++) snapshot = await sim.advance(snapshot);
        frame = await sim.view(snapshot);
        show();
        return frame.regions[0].tick;
      },
      /**
       * Evidence tooling (M2): adopt a sealed checkpoint of the same rules
       * and radius (restored and validated by the engine; it becomes this
       * page's authoritative world).
       */
      load: async (sealed: typeof snapshot) => {
        const restored = await sim.restore(sealed);
        if (restored.regions[0].radius !== frame.radius) throw Error('radius mismatch');
        snapshot = sealed;
        frame = await sim.view(snapshot);
        show();
        return frame.regions[0].tick;
      },
      /** A transport command as the owner of the regions it touches (M2). */
      transport: async (cmd: Parameters<typeof sim.command>[2]) => {
        const owner = (await sim.restore(snapshot)).regions[0].owner;
        const r = await sim.command(snapshot, owner, cmd);
        snapshot = r.snapshot;
        frame = await sim.view(snapshot);
        show();
        return r.result;
      },
      /**
       * Reservations of the current world (M2R evidence): drawn as rings
       * when `show` is set. Observer tooling only.
       */
      reservations: async (show = false) => {
        const list = (await sim.restore(snapshot)).transport?.reservations ?? [];
        screen.marks(show ? list.map((r) => ({ at: r.at, radius: r.radius, kind: r.kind })) : []);
        return list;
      },
      /** Boarding / landing transition length in ms (evidence tooling, M2R). */
      rideMs: (ms: number) => screen.rideMs(ms),
      /** Voyage planner executor statistics and planning outcomes (M2R.1 evidence). */
      planner: () => sim.planner.stats(),
      outcomes: () => sim.outcomes,
      /** Vessel views of the current frame and their rendered poses (M2). */
      vessels: () => ({ views: frame.regions.flatMap((r) => r.vessels ?? []), rendered: screen.vessels() }),
      /**
       * natural8 (S2 evidence): depleted food sources of the current frame
       * ([placement id, units]), the survival record (stats, last events)
       * and how many bushes the renderer draws bare. Observer tooling only.
       */
      food: () => ({
        depleted: frame.regions.flatMap((r) => r.food ?? []),
        survival: (frame as { survival?: unknown }).survival ?? null,
        rendered: screen.food(),
      }),
      overlay: (mode: OverlayMode | null) => showOverlay(mode),
      terrain: () => screen.terrain(),
      warmup: () => screen.warmup(),
      memory: () => screen.memory(),
      orbit: (yaw: number, pitch: number, zoom: number) =>
        screen.orbit(yaw, pitch, zoom),
      stand: (
        up: [number, number, number],
        forward: [number, number, number],
        pitch?: number,
        height?: number,
      ) => screen.stand(up, forward, pitch, height),
      actorUp: (id: string) => screen.actorUp(id),
      metrics: () => ({
        fps: screen.fps(),
        summary: screen.metrics(),
        triangles: screen.triangles(),
        patches: screen.detail(),
      }),
    };
  }
  const legend = document.querySelector('#legend');
  function showOverlay(mode: OverlayMode | null) {
    const g = geography(frame.seed, models[rules].geography);
    if (!mode || !g.atlas || !overlayModes.includes(mode)) {
      screen.overlay();
      if (legend) legend.textContent = '';
      return { ms: 0, legend: '' };
    }
    const t = performance.now();
    screen.overlay(overlayPixels(g, mode));
    const text = overlayLegend(g, mode);
    if (legend) legend.textContent = text;
    return { ms: performance.now() - t, legend: text };
  }
  const overlay = document.querySelector<HTMLSelectElement>('#overlay');
  if (overlay) overlay.onchange = () => showOverlay((overlay.value || null) as OverlayMode | null);
  if (exploration)
    setInterval(() => {
      document.querySelector('#metrics')!.textContent =
        screen.detail() +
        ' mảnh · ' +
        screen.metrics() +
        ' · ' +
        screen.fps() +
        ' FPS · ' +
        (() => {
          const t = screen.terrain();
          return t
            ? Math.round(screen.triangles() / 1000) +
                'k tam giác · ' +
                t.instances +
                ' GLB · chờ ' +
                t.pending +
                ' · cache ' +
                t.cached
            : '';
        })() +
        ' · XYZ ' +
        screen
          .position()
          .map((x) => x.toFixed(3))
          .join(' ');
    }, 500);
  let playing = false,
    pending = false;
  function show() {
    const region = frame.regions.find((region) =>
      region.actors.some((a) => a.id === actor.value),
    )!;
    const npc = region.actors.find((a) => a.id === actor.value)!;
    notice.textContent =
      'Tick ' + region.tick + ' · ' + (playing ? 'Đang chạy' : 'Tạm dừng');
    state.textContent =
      region.id +
      ' · ' +
      npc.action +
      '\n' +
      npc.distance.toFixed(2) +
      ' m · ' +
      region.ambient.toFixed(1) +
      ' °C';
  }
  async function step() {
    if (pending) return;
    pending = true;
    try {
      snapshot = await sim.advance(snapshot);
      frame = await sim.view(snapshot);
      show();
    } catch (error) {
      playing = false;
      run.textContent = 'Chạy';
      notice.textContent = String(error);
    } finally {
      pending = false;
    }
  }
  camera.onchange = () => screen.view(camera.value);
  actor.onchange = show;
  const landmark = document.querySelector<HTMLSelectElement>('#landmark');
  if (landmark && rules !== 'legacy') {
    // Viewpoints found in this world's geography (no fixture coordinates).
    const names: Record<string, string> = {
      coast: 'Bờ biển',
      river: 'Bờ sông',
      bridge: 'Cầu',
      pass: 'Đèo',
      forest: 'Rừng',
      ridge: 'Núi',
    };

    landmark.replaceChildren(
      new Option('Gần NPC', ''),
      ...spots().map((l, i) => new Option(names[l.name], String(i))),
    );
    landmark.onchange = () => {
      camera.value = 'ground';
      const l = spots()[Number(landmark.value)];
      if (!l) return screen.landmark(undefined);
      screen.stand(l.up, tangent(l.up, point(l.look)), 0.05);
    };
  } else if (landmark)
    landmark.onchange = () => {
      camera.value = 'ground';
      screen.landmark(
        landmark.value
          ? (landmark.value.split(',').map(Number) as [number, number])
          : undefined,
      );
    };
  run.onclick = () => {
    playing = !playing;
    run.textContent = playing ? 'Tạm dừng' : 'Chạy';
    show();
  };
  document.querySelector<HTMLButtonElement>('#step')!.onclick = () =>
    void step();
  setInterval(() => {
    if (playing) void step();
  }, 180);
  show();
}
