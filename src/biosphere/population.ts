import { grantReserve } from '../survival/reserve';
import { actor, type Region, type Actor } from '../planet/simulation';
import type { Planet } from '../planet/state';
import { seasonAt } from '../host/ecology';
import { SphericalWorld, tangent, neighbours } from '../planet/geometry';
import { journey, cell, type Journey } from './terrain';
import { geography } from './geography';

export function sample(seed: number, tick: number, id: string) {
  let n = seed ^ Math.imul(tick, 2654435761);
  for (const c of id) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
export type Genome = {
  version: 1;
  thermal: number;
  stride: number;
  generation: number;
  parent: string;
};
const unit = (x: number) => Math.max(0, Math.min(1, x));
export function inherit(
  g: Genome,
  parent: string,
  seed: number,
  tick: number,
  scale: number,
): Genome {
  const vary = (k: 'stride' | 'thermal') =>
    unit(g[k] + scale * (2 * sample(seed, tick, parent + k) - 1));
  return {
    version: 1,
    thermal: vary('thermal'),
    stride: vary('stride'),
    generation: g.generation + 1,
    parent,
  };
}
export function founder(seed: number, id: string): Genome {
  return {
    version: 1,
    thermal: sample(seed, 0, id),
    stride: sample(seed, 1, id),
    generation: 0,
    parent: '',
  };
}
export function fit(temp: number, g: Genome) {
  return unit(1 - Math.abs(temp - (8 + 20 * g.thermal)) / 20);
}
export function habitat(r: Region) {
  const [food, water] = r.patches.map((p) => p.stock);
  const supply = 30 / seasonAt(r.tick, r.seed, r.id).growthTicks;
  const suitability =
    (unit(1 - Math.abs(r.ambient - 18) / 30) * Math.min(food, water)) / 3;
  const living = r.actors.filter((a) => a.vitals.health > 0);
  const area = (4 * Math.PI * r.radius ** 2) / 6;
  return {
    face: r.id,
    food,
    water,
    suitability,
    capacity: Math.floor((suitability * (food + supply) * area) / 1000),
    population: living.length,
    density: living.length / area,
    demand: living.reduce((n, a) => n + a.vitals.hunger, 0),
  };
}
export function diversity(counts: number[]) {
  const sum = counts.reduce((a, b) => a + b, 0);
  const shares = counts.filter((x) => x > 0).map((x) => x / sum);
  return {
    richness: shares.length,
    shannon: -shares.reduce((a, x) => a + x * Math.log(x), 0),
  };
}
export type Life = {
  version: 1;
  mutation: number;
  selection: boolean;
  lifeSpan: number;
  births: number;
  deaths: number;
  migrations: number;
  genes: Record<string, Genome>;
  trips: Record<string, Journey>;
  history: number[][];
};
export function initialize(regions: Region[]): Life {
  const genes: Life['genes'] = {};
  for (const r of regions)
    for (const a of r.actors) genes[a.id] = founder(r.seed, a.id);
  return {
    version: 1,
    mutation: 0.12,
    selection: true,
    lifeSpan: 480,
    genes,
    trips: {},
    births: 0,
    deaths: 0,
    migrations: 0,
    history: [],
  };
}
export function report(p: Planet) {
  const l = p.life!;
  const living = p.regions
    .flatMap((r) => r.actors)
    .filter((a) => a.vitals.health > 0);
  const deer = living.filter((a) => a.policy === 'grazer');
  const genes = deer.map((a) => l.genes[a.id]);
  return {
    habitats: p.regions.map(habitat),
    births: l.births,
    deaths: l.deaths,
    migrations: l.migrations,
    alive: living.length,
    deer: deer.length,
    thermalBins: [0, 1, 2, 3].map(
      (bin) =>
        genes.filter((g) => Math.min(3, Math.floor(g.thermal * 4)) === bin)
          .length,
    ),
    meanThermal: genes.length
      ? genes.reduce((s, g) => s + g.thermal, 0) / genes.length
      : null,
    generation: Math.max(0, ...genes.map((g) => g.generation)),
    ...diversity([deer.length, living.length - deer.length]),
  };
}
export function lottery(weights: number[], random: number) {
  let draw = random * weights.reduce((a, b) => a + b, 0);
  return weights.findIndex((w) => (draw -= w) < 0);
}
// A single cohort lottery per habitat. A successful recruit costs one plant unit.
export function turnover(p: Planet) {
  const l = p.life!;
  for (const r of p.regions) {
    const { tick, seed } = r;
    r.actors = r.actors.filter((a) => {
      if (a.policy !== 'grazer' || (a.age < l.lifeSpan && a.vitals.health > 0))
        return true;
      l.deaths++;
      delete l.genes[a.id];
      delete l.trips[a.id];
      return false;
    });
    if (tick % 60) continue;
    const h = habitat(r);
    const adults = r.actors.filter(
      (a) =>
        a.policy === 'grazer' &&
        a.age >= 50 &&
        a.meals &&
        a.vitals.health > 0.3,
    );
    // A disperser has only a compass bearing, never the destination's stock.
    if (tick % 240 === 0 && h.population > h.capacity && adults.length > 1) {
      const emigrant = adults.find((a) => !l.trips[a.id]);
      if (emigrant) {
        const exit = neighbours(r.id)[
          Math.floor(sample(seed, tick, 'exit' + r.id) * 4)
        ];
        // Towards the neighbouring region's resource site (its face centre
        // except under continents-2, where the centre may be sea).
        const geo = p.version === 2 && p.world ? p.world.geography : 'fixture-1';
        l.trips[emigrant.id] = journey(geography(seed, geo).siteCell(exit));
      }
    }
    if (
      !adults.length ||
      h.population >= h.capacity ||
      !h.food ||
      r.actors.length >= 7 ||
      Object.keys(l.genes).length >= 20
    )
      continue;
    const weights = adults.map((a) =>
      l.selection ? fit(r.ambient, l.genes[a.id]) : 1,
    );
    const parent = adults[lottery(weights, sample(seed, tick, r.id))];
    if (!parent) continue;
    const id = 'Deer-' + ++l.births;
    l.genes[id] = inherit(
      l.genes[parent.id],
      parent.id,
      seed,
      tick,
      l.mutation,
    );
    r.patches[0].stock--;
    const child = actor(id, 'grazer', [...parent.up], [...parent.forward]);
    child.vitals = { ...child.vitals, hunger: 0.4 };
    // reserve-1 worlds: a newborn gets its own reserve once.
    if (parent.reserve) child.reserve = grantReserve('deer');
    r.actors.push(child);
  }
  const tick = p.regions[0].tick;
  if (tick % 60 === 0) {
    const s = report(p);
    l.history.push([
      tick,
      s.alive,
      s.births,
      s.deaths,
      s.generation,
      s.shannon,
      s.meanThermal ?? -1,
    ]);
    l.history = l.history.slice(-24);
  }
}
// Local grazer reflex, with no inherited navigation memory.
export function forage(a: Actor, r: Region, w: SphericalWorld) {
  const need = a.vitals.thirst > a.vitals.hunger ? 'water' : 'plant';
  const patch = r.patches.find(
    (p) => p.kind === need && p.stock && w.distance(a.up, p.up) < 8,
  );
  if (!patch || Math.max(a.vitals.thirst, a.vitals.hunger) < 0.28)
    return 'rest';
  if (w.distance(a.up, patch.up) < 1)
    return need === 'plant' ? 'consume' : 'drink';
  a.forward = tangent(a.up, patch.up);
  return 'move';
}
