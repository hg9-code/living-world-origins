import { SphericalWorld, type V } from '../planet/geometry';
import { authority, ModelWorld } from './authority';
import { locate, surface } from './terrain';

// Host render projection only. Water vertices represent the surface, not the bed.
// Geography follows the world's authoritative model (legacy by default).
export class HabitatGlobe extends ModelWorld {
  override terrain(v: V): ReturnType<SphericalWorld['terrain']> {
    const k = authority(this).kind(locate(v), 0),
      t = surface(k);
    const biome =
      k === 'ocean'
        ? 'ocean'
        : k === 'forest'
          ? 'forest'
          : k === 'bridge'
            ? 'valley'
            : t.depth
              ? 'river'
              : k === 'ice' || k === 'cold'
                ? 'tundra'
                : t.slope || !t.width
                  ? 'mountain'
                  : 'grassland';
    return {
      ...super.terrain(v),
      biome,
      height: Math.max(0, t.elevation),
      water: t.depth > 0 && k !== 'bridge',
    };
  }
}
