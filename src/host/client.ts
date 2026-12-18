import { check, validateView } from '../planet/state';
import { faces, SphericalWorld } from '../planet/geometry';
import type { View } from '../planet/simulation';
import { uuid } from '../peer/fields';
import { validModel } from '../biosphere/authority';
export type Frame = {
  ecology?: ReturnType<typeof import('../biosphere/population').report>;
  census: ReturnType<typeof import('./ecology').census>;
  seasons: string[];
  session: string;
  revision: number;
  term: number;
  seed: number;
  radius: number;
  version?: 1 | 2;
  world?: import('../biosphere/authority').WorldModel;
  regions: View[];
  leader: string | null;
  paused: boolean;
};
export class ClientReconnectionManager {
  current?: Frame;
  accept(f: Frame) {
    const last = this.current;
    check(
      uuid(f.session) &&
        Number.isSafeInteger(f.revision) &&
        f.revision > 0 &&
        Number.isSafeInteger(f.term) &&
        f.term > 0 &&
        Array.isArray(f.regions) &&
        f.regions.length === faces.length,
    );
    new SphericalWorld(f.radius, f.seed);
    check(f.world === undefined || validModel(f.world));
    const actors = new Set<string>();
    f.regions.forEach((v, i) => {
      validateView(v, !!f.ecology);
      check(v.id === faces[i] && v.tick === f.regions[0].tick);
      for (const a of v.actors) {
        check(!actors.has(a.id));
        actors.add(a.id);
      }
    });
    if (last)
      check(
        f.session === last.session &&
          f.radius === last.radius &&
          f.seed === last.seed &&
          JSON.stringify(f.world) === JSON.stringify(last.world) &&
          f.revision >= last.revision &&
          f.term >= last.term &&
          f.regions[0].tick >= last.regions[0].tick,
      );
    this.current = f;
  }
}
