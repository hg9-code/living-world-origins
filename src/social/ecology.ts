import { random } from '../rl/policy';
import { distance, type ObjectState, type Point } from '../simulation/world';
export type Patch = {
  shape: ObjectState;
  stock: number;
  capacity: number;
  interval: number;
  next: number;
};
export function patch(
  kind: ObjectState['kind'],
  x: number,
  y: number,
  units = 2,
  interval = 20,
): Patch {
  const body = { x, y, radius: 0.45 };
  const shape: ObjectState =
    kind === 'plant'
      ? { ...body, kind, hue: 0.32, sound: 0, nutrition: 0.72, toxicity: 0 }
      : {
          ...body,
          kind,
          hue: kind === 'water' ? 0.56 : 0.08,
          sound: kind === 'water' ? 0.8 : 0,
        };
  return {
    shape,
    stock: kind === 'rock' ? 1 : units,
    capacity: kind === 'rock' ? 1 : units,
    interval,
    next: 0,
  };
}
export function harvest(p: Patch, round: number) {
  if (p.stock <= 0 || p.shape.kind === 'rock') return false;
  if (p.stock === p.capacity) p.next = round + p.interval;
  p.stock--;
  return true;
}
export function regrow(p: Patch, round: number) {
  if (p.stock < p.capacity && round >= p.next) {
    p.stock++;
    p.next = round + p.interval;
  }
}
export type Scene =
  | 'field'
  | 'lesson'
  | 'novel'
  | 'blocked'
  | 'practice'
  | 'transfer'
  | 'pool'
  | 'grove';
export function habitat(seed: number, scene: Scene, n: number) {
  const rng = random(seed);
  const spots: (Point & { angle: number })[] = [];
  const patches: Patch[] = [];
  const water = seed % 2 === 0;
  if (scene === 'field') {
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n,
        r = Math.max(1.7, n * 0.15);
      spots.push({ x: r * Math.cos(a), y: r * Math.sin(a), angle: a });
    }
    for (let i = 0; i < 36; i++) {
      const a = rng() * Math.PI * 2,
        r = 1 + rng() * 5.5,
        x = r * Math.cos(a),
        y = r * Math.sin(a);
      if (
        [...spots, ...patches.map((p) => p.shape)].some(
          (o) => distance(o, { x, y }) < 1.05,
        )
      )
        continue;
      patches.push(
        patch(
          i % 5 === 0 ? 'rock' : i % 3 === 0 ? 'water' : 'plant',
          x,
          y,
          2,
          12 + Math.floor(rng() * 12),
        ),
      );
    }
  } else if (scene === 'pool' || scene === 'grove') {
    for (let i = 0; i < n; i++) {
      const a = (i * Math.PI * 2) / n;
      spots.push({
        x: 0.9 * Math.cos(a),
        y: 0.9 * Math.sin(a),
        angle: a + Math.PI,
      });
    }
    patches.push(
      patch(
        scene === 'pool' ? 'water' : 'plant',
        0,
        0,
        scene === 'pool' ? 2 : 1,
        4,
      ),
    );
  } else {
    spots.push({ x: 0, y: 0, angle: 0 });
    const a =
      (rng() - 0.5) *
      (scene === 'transfer' || scene === 'novel' ? 2 * Math.PI : 1.55);
    const r = 1.1 + rng() * 1.8;
    patches.push(
      patch(water ? 'water' : 'plant', r * Math.cos(a), r * Math.sin(a), 1, 60),
    );
    if (scene === 'lesson' || scene === 'novel' || scene === 'blocked') {
      const eye = { x: -1, y: -3, angle: 1.05 };
      if (distance(eye, patches[0].shape) < 0.75) {
        eye.y = -4;
        eye.angle = 1.2;
      }
      spots.push(eye);
      if (scene === 'blocked') {
        // Cover the observer's entire field with a physical arc of opaque rocks.
        for (let k = -1; k <= 1; k++) {
          const angle = 1.05 + k * 0.72;
          patches.push(
            patch('rock', -1 + Math.cos(angle), -3 + Math.sin(angle)),
          );
        }
      }
    }
  }
  return { spots, patches, ambient: 16 + rng() * 12, water };
}
