import { cross, dot, normal, region, SphericalWorld, type V } from './geometry';
// Coordinates in a private dead-reckoning frame. Only sensed edges are routable.
export type Landmark = {
  up: V;
  height: number;
  biome: string;
  water: boolean;
  blocked?: boolean;
  resource?: string;
};
export class SphericalPathPlanner {
  private nodes: Landmark[] = [];
  private edges = new Map<number, Set<number>>();
  private cache = new Map<string, number[]>();
  constructor(private radius: number) {}
  observe(point: Landmark, from?: number) {
    if (this.nodes.length >= 256) throw Error('Route memory full');
    const i = this.nodes.push(structuredClone(point)) - 1;
    this.edges.set(i, new Set());
    if (from !== undefined) this.connect(from, i);
    return i;
  }
  connect(a: number, b: number) {
    if (!this.edges.has(a) || !this.edges.has(b))
      throw Error('Unknown waypoint');
    this.edges.get(a)!.add(b);
    this.edges.get(b)!.add(a);
    this.cache.clear();
  }
  update(i: number, point: Landmark) {
    if (!this.nodes[i]) throw Error('Unknown waypoint');
    this.nodes[i] = structuredClone(point);
    this.cache.clear();
  }
  seek(resource: string) {
    return this.nodes.findIndex((n) => n.resource === resource && !n.blocked);
  }
  route(start: number, end: number, dry = true, avoid: string[] = []) {
    const key = JSON.stringify([start, end, dry, avoid]);
    const hit = this.cache.get(key);
    if (hit) return hit.slice();
    if (!this.nodes[start] || !this.nodes[end]) return [];
    const usable = (i: number) => {
      const n = this.nodes[i];
      return !n.blocked && (!dry || !n.water) && !avoid.includes(n.biome);
    };
    const cells = this.nodes.map((n) => region(n.up));
    // Build the coarse corridor only from known passable crossings.
    const queue = [[cells[start]]],
      seen = new Set(queue[0]);
    let corridor: typeof cells = [];
    for (const path of queue) {
      const tail = path.at(-1)!;
      if (tail === cells[end]) {
        corridor = path;
        break;
      }
      for (const [i, links] of this.edges)
        if (cells[i] === tail && (usable(i) || i === start))
          for (const j of links)
            if (usable(j) && !seen.has(cells[j])) {
              queue.push([...path, cells[j]]);
              seen.add(cells[j]);
            }
    }
    if (!corridor.length) return [];
    const w = new SphericalWorld(this.radius);
    // A disconnected corridor can require leaving and re-entering the same face.
    for (const restrict of [true, false]) {
      const open = new Set([start]),
        cost = this.nodes.map(() => Infinity),
        prev: number[] = [];
      cost[start] = 0;
      while (open.size) {
        const i = [...open].reduce((a, b) => (cost[a] <= cost[b] ? a : b));
        open.delete(i);
        if (i === end) {
          const path = [i];
          while (path[0] !== start) path.unshift(prev[path[0]]);
          if (this.cache.size >= 32) this.cache.clear();
          this.cache.set(key, path.slice());
          return path;
        }
        for (const j of this.edges.get(i)!) {
          if (!usable(j) || (restrict && !corridor.includes(cells[j])))
            continue;
          const a = this.nodes[i],
            b = this.nodes[j];
          const d =
            cost[i] +
            w.distance(a.up, b.up) +
            4 * Math.abs(a.height - b.height);
          if (d < cost[j]) {
            cost[j] = d;
            prev[j] = i;
            open.add(j);
          }
        }
      }
    }
    return [];
  }
}
// Relative breadcrumb vectors, quantised to bound private wire payloads.
export type Trail = { points: V[]; returning: boolean };
export function survey(
  trail: Trail,
  radius: number,
  scans: { angle: number; rise: number; water: boolean }[],
) {
  const step = Math.min(1.6, radius * 0.05);
  let angle = 0;
  if (!trail.returning) {
    const choice =
      trail.points.length < 32
        ? scans
            .filter((s) => !s.water)
            .sort(
              (a, b) =>
                Math.abs(a.angle) +
                Math.abs(a.rise) -
                Math.abs(b.angle) -
                Math.abs(b.rise),
            )[0]
        : undefined;
    if (choice) {
      angle = choice.angle;
      trail.points.push([100000, 0, 0]);
    } else {
      // Plan once, then consume the cached egocentric route as the sensor frame moves.
      const graph = new SphericalPathPlanner(radius);
      const point = (up: V) => ({
        up,
        height: 0,
        biome: 'visited',
        water: false,
      });
      graph.observe(point([1, 0, 0]));
      const visited = trail.points.slice().reverse();
      visited.forEach((v, i) => graph.observe(point(normal(v)), i));
      trail.points = graph
        .route(0, visited.length)
        .slice(1)
        .reverse()
        .map((i) => visited[i - 1]);
      trail.returning = true;
    }
  }
  if (trail.returning) {
    const p = trail.points.at(-1);
    if (!p) return { angle, distance: 0 };
    angle = Math.atan2(p[2], p[1]);
    trail.points.pop();
  }
  const f: V = [0, Math.cos(angle), Math.sin(angle)];
  const pose = new SphericalWorld(radius).travel(
    { up: [1, 0, 0], forward: f },
    step,
  );
  const basis = [pose.up, pose.forward, cross(pose.up, pose.forward)];
  trail.points = trail.points.map(
    (v) => basis.map((n) => Math.round(dot(n, v))) as V,
  );
  return { angle, distance: step };
}
