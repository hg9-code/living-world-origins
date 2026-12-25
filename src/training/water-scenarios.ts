// Experiment-only placement and evidence. Never passes a route to a policy.
import { authority, type ModelWorld } from '../biosphere/authority';
import { region, tangent, type V } from '../planet/geometry';
import { accessibleDrink, clearWaterLine, drinkNear, heardWater, reach } from '../survival/water';
import { geography } from '../biosphere/geography';
import { habitatAt } from '../biosphere/ecosystems';
import { survival1 } from '../survival/rules';
import type { Actor } from '../planet/simulation';

export type WaterScenario = 'W1' | 'W2' | 'W3' | 'W4' | 'W5' | 'W6' | 'W7' | 'W8' | 'W9' | 'W10';

export function waterScenario(w: ModelWorld, actor: Actor, scenario: WaterScenario) {
  const A = authority(w);
  const g = geography(w.seed, w.model.geography);
  const opensAtBank = scenario === 'W1' || scenario === 'W5' || scenario === 'W6';
  const displaced = scenario === 'W2' || scenario === 'W3' || scenario === 'W4';
  const routeLimit = scenario === 'W2' ? 100 : 25;
  const face = region(actor.up);

  const banks: ReturnType<typeof drinkNear> = [];
  for (const point of drinkNear(w, actor.up, 25)) {
    if (region(point.bank) !== face || banks.some((p) => w.distance(p.bank, point.bank) < 1)) continue;
    if (!accessibleDrink(w, point.bank, survival1.drinkReach)) continue;
    banks.push(point);
    if (banks.length >= (opensAtBank ? 1 : 12)) break;
  }

  for (const source of banks) {
    const starts: V[] = [];
    if (opensAtBank) starts.push(source.bank);
    else if (!displaced) starts.push(actor.up);
    else {
      const distances = scenario === 'W2' ? [survival1.hearing + 4] : [4, 6, 8];
      for (const distance of distances) for (let i = 0; i < 12; i++) {
        const theta = i * Math.PI / 6;
        const forward = tangent(source.bank, [Math.cos(theta), 0.35, Math.sin(theta)]);
        const at = w.travel({ up: source.bank, forward }, distance).up;
        if (region(at) !== face || !A.standable(at, 0.275) || A.depth(at) > 0) continue;
        const blocker = A.blocked(at, source.bank, 0.275)?.reason;
        if (scenario === 'W3' && blocker !== 'rock') continue;
        if (scenario === 'W4' && blocker !== 'slope' && blocker !== 'step') continue;
        if (scenario === 'W2') {
          if (drinkNear(w, at, 9).length || heardWater(w, at, survival1.hearing).length) continue;
        } else if (clearWaterLine(w, at, source.water, 1.6)) continue;
        starts.push(at);
      }
    }

    for (const at of starts) {
      const habitat = habitatAt(g, at);
      if (scenario === 'W9' && !habitat.biome.includes('plateau')) continue;
      if (scenario === 'W10' && habitat.continent !== 'CONTINENT_C') continue;
      const routing = reach(w, at, source.bank, 0.3, 1500, routeLimit);
      if (!routing.ok) continue;
      if (displaced) actor.forward = tangent(at, source.bank);
      if (opensAtBank) actor.forward = tangent(at, source.water);
      if (scenario === 'W6') actor.forward = [-actor.forward[0], -actor.forward[1], -actor.forward[2]];
      actor.up = at;
      return {
        actor: actor.id, biome: habitat.biome, continent: habitat.continent,
        up: actor.up, forward: actor.forward, physiology: actor.vitals, reserve: actor.reserve,
        source: { bank: source.bank, water: source.water, distance: w.distance(at, source.water) },
        routeMetres: routing.metres,
        directBlocker: A.blocked(at, source.bank, 0.275)?.reason ?? null,
      };
    }
  }
  throw Error('No standable start matching fixture conditions');
}
