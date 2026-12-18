import type { Face } from '../planet/geometry';
import type { Planet } from '../planet/state';

// One season per 600 simulation ticks. Opposite polar faces have opposite seasons.
// No wall-clock reads: restart and replay derive the same conditions.
export function seasonAt(tick: number, seed: number, face: Face) {
  const phase =
    (Math.floor(tick / 600) + (seed % 4) + (face === 'S' ? 2 : 0)) % 4;
  return {
    season: ['spring', 'summer', 'autumn', 'winter'][phase],
    temperatureOffset: [0, 4, 0, -4][phase],
    growthTicks: [20, 30, 40, 60][phase],
  };
}
export function census(p: Planet) {
  const actors = p.regions.flatMap((r) => r.actors);
  const alive = actors.filter((a) => a.vitals.health > 0);
  const stock = (kind: 'plant' | 'water') =>
    p.regions.reduce(
      (total, r) =>
        total +
        r.patches
          .filter((x) => x.kind === kind)
          .reduce((n, x) => n + x.stock, 0),
      0,
    );
  return {
    alive: alive.length,
    humanoids: alive.filter((a) => a.policy !== 'grazer').length,
    herbivores: alive.filter((a) => a.policy === 'grazer').length,
    plants: stock('plant'),
    water: stock('water'),
    intakes: actors.reduce((n, a) => n + a.meals, 0),
  };
}
