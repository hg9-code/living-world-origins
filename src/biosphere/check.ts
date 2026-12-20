import { exact } from '../peer/wire';
import { kinds, size, statuses } from './terrain';
import type { Life } from './population';
const nat = (x: number) => Number.isSafeInteger(x) && x >= 0;
const unit = (x: number) => Number.isFinite(x) && x >= 0 && x <= 1;
const cell = (x: number) => nat(x) && x < 6 * size * size;
/** `founders`: actors a world starts with (5, plus founders-1 founders). */
export function validLife(l: Life, ids: Set<string>, tick: number, founders = 5) {
  return (
    exact(
      l,
      'version mutation selection lifeSpan births deaths migrations genes trips history',
    ) &&
    ids.size <= 20 &&
    l.version === 1 &&
    unit(l.mutation) &&
    typeof l.selection === 'boolean' &&
    nat(l.lifeSpan) &&
    l.lifeSpan > 0 &&
    [l.births, l.deaths, l.migrations].every(nat) &&
    ids.size === founders + l.births - l.deaths &&
    !Array.isArray(l.trips) &&
    !Array.isArray(l.genes) &&
    Object.keys(l.genes).length === ids.size &&
    [...ids].every((id) => {
      const g = l.genes[id];
      return (
        g &&
        exact(g, 'version thermal stride generation parent') &&
        g.version === 1 &&
        unit(g.thermal) &&
        unit(g.stride) &&
        nat(g.generation) &&
        g.generation <= l.births &&
        (/^Deer-\d+$/.test(id)
          ? Number(id.slice(5)) <= l.births &&
            g.generation > 0 &&
            /^Deer-([EF]|[1-9]\d*)$/.test(g.parent) &&
            g.parent !== id
          : g.parent === '' && g.generation === 0)
      );
    }) &&
    Object.entries(l.trips).every(
      ([id, j]) =>
        ids.has(id) &&
        exact(j, 'goal route status attempts seen rejected exposure') &&
        cell(j.goal) &&
        nat(j.attempts) &&
        j.attempts <= 48 &&
        statuses.includes(j.status) &&
        unit(j.exposure) &&
        j.seen.length <= 100 &&
        j.seen.every(
          (x) => nat(x) && cell(Math.floor(x / 16)) && x % 16 < kinds.length,
        ) &&
        j.route.length <= 100 &&
        j.route.every(cell) &&
        j.rejected.length <= 16 &&
        j.rejected.every(cell),
    ) &&
    Array.isArray(l.history) &&
    l.history.length <= 24 &&
    l.history.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 7 &&
        row.every(Number.isFinite) &&
        nat(row[0]) &&
        row[0] <= tick,
    )
  );
}
