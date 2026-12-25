// Experiment-only placement and evidence. Never passes a route to a policy.
import { authority, type ModelWorld } from '../biosphere/authority';
import { region, tangent, type V } from '../planet/geometry';
import { accessibleDrink, clearWaterLine, drinkNear, reach } from '../survival/water';
import { survival1 } from '../survival/rules';
import type { Actor } from '../planet/simulation';

export type WaterScenario = 'W1' | 'W2' | 'W3' | 'W4' | 'W5' | 'W6' | 'W7' | 'W8' | 'W9' | 'W10';

export function waterScenario(w: ModelWorld, actor: Actor, scenario: WaterScenario) {
  const A = authority(w);
  const source = drinkNear(w, actor.up, 25).find((point) =>
    region(point.bank) === region(actor.up) &&
    reachableBank(w, point.bank) && reach(w, actor.up, point.bank, 0.3, 2000, 25).ok,
  );
  if (!source) throw Error('No validated fixture bank');
  if (scenario === 'W1' || scenario === 'W5' || scenario === 'W6') {
    actor.up = source.bank;
    actor.forward = tangent(actor.up, source.water);
    if (scenario === 'W6') actor.forward = [-actor.forward[0], -actor.forward[1], -actor.forward[2]];
  } else if (scenario === 'W2' || scenario === 'W3' || scenario === 'W4') {
    const distance = scenario === 'W2' ? 10 : 5;
    const start = actor.up;
    const candidates = Array.from({ length: 16 }, (_, i) => {
      const d = i * Math.PI / 8;
      const forward = tangent(source.bank, [Math.cos(d), 0.35, Math.sin(d)]);
      return w.travel({ up: source.bank, forward }, distance).up;
    });
    const at = candidates.find((p) => {
      if (region(p) !== region(start) || !A.standable(p, 0.275) || A.depth(p) > 0) return false;
      const visible = clearWaterLine(w, p, source.water, 1.6);
      if (scenario === 'W2' && drinkNear(w, p, 9).length) return false;
      if (scenario !== 'W2' && visible) return false;
      const blocker = A.blocked(p, source.bank, 0.275)?.reason;
      if (scenario === 'W3' && blocker !== 'rock') return false;
      if (scenario === 'W4' && blocker !== 'slope' && blocker !== 'step') return false;
      return reach(w, p, source.bank, 0.3, 2000, 25).ok;
    });
    if (!at) throw Error('No standable start matching fixture conditions');
    actor.up = at;
    actor.forward = tangent(at, source.bank);
  }
  const routing = reach(w, actor.up, source.bank, 0.3, 2000, 25);
  if (!routing.ok) throw Error('Fixture has no verified walking route');
  return {
    actor: actor.id,
    up: actor.up,
    forward: actor.forward,
    physiology: actor.vitals,
    reserve: actor.reserve,
    source: { bank: source.bank, water: source.water, distance: w.distance(actor.up, source.water) },
    routeMetres: routing.metres,
    directBlocker: A.blocked(actor.up, source.bank, 0.275)?.reason ?? null,
  };
}

function reachableBank(w: ModelWorld, p: V) {
  return !!accessibleDrink(w, p, survival1.drinkReach);
}
