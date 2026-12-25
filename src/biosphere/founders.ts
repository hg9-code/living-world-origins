// Continental founder populations (Phase 12A.1R.2-OPT.4R.4-M1, rule
// `founders-1`, natural5 worlds).
//
// Every continent gets its own founding humanoid group in its own region
// (cube face), placed at a safe spawn site chosen from the ecosystem
// suitability (`spawnRegions`, restricted to one face and, for the highland
// continent, to plateau cells), then checked point by point (`spawnPoint`)
// against the authoritative world: standable ground, dry land, gentle local
// slope, plant-food habitat (`habitatAt`), the region's two resource patches
// standable and reachable, a reachable local area (no isolated summit) and
// no collision proxy overlap. The region's resource site moves to that
// spawn site, so founders forage the region's own patches like Fern-E/F.
//
// The result is deterministic in (seed, radius, model) and computed by the
// host only: founders keep no global map, atlas or route. Placement happens
// once, at world creation or explicit migration; nothing is teleported later.
import { SphericalWorld, cross, dot, faces, mix, normal, region, type Face, type V } from "../planet/geometry";
import { authority, worldOf, type WorldModel } from "./authority";
import { continentIds, LANDFORM, type ContinentId } from "./continents3";
import { habitatAt, spawnPoint, spawnRegions } from "./ecosystems";
import { geography } from "./geography";
import { locate, point } from "./terrain";
import { foodNear } from "../survival/resources";
import { drinkNear } from "../survival/water";
import { habitat1 } from "../survival/rules";
import { foodPath, HabitatError, reject, waterPath, type HabitatPath, type Rejections } from "./habitat";

/**
 * founders-1 parameters. `founders`: humanoid founders per continent (1–3:
 * a region holds at most 8 actors and an ecology world at most 20 living
 * actors). `highland`: the continent whose founders settle a plateau when
 * a safe plateau site exists (else its best site, reported).
 */
export const foundersConfig = Object.freeze({
  founders: Object.freeze({ CONTINENT_A: 2, CONTINENT_B: 2, CONTINENT_C: 2 } as Record<ContinentId, number>),
  highland: "CONTINENT_B" as ContinentId,
  /** Regions tried last (they hold Nova, Fern and Deer founders). */
  shared: Object.freeze(["E", "F"] as Face[]),
  /** Spawn safety (metres, degrees). */
  maxSlope: 20,
  localArea: 6,
  reachableShare: 0.6,
  /** Smallest supported radius (R32 relief: no safe C site, measured). */
  minRadius: 128,
  /** Spawn regions tried per continent and face. */
  regionsPerFace: 8,
  ring: Object.freeze([1.6, 2.6, 3.6]),
});
export type FoundersConfig = typeof foundersConfig;

/** Founder id prefix: `Kin-<continent letter><index>`. */
export const founderId = (continent: ContinentId, i: number) => "Kin-" + continent.slice(-1) + (i + 1);
export const founderPattern = /^Kin-[ABC][1-3]$/;

export type FounderSite = {
  continent: ContinentId;
  face: Face;
  up: V;
  forward: V;
  /** Plateau site (the highland continent), or false when none was safe. */
  plateau: boolean;
  landform: string;
  biome: string;
  /** Spawn-region suitability (0–1) and local checks. */
  score: number;
  slopeDeg: number;
  reachable: number;
  founders: { id: string; up: V; forward: V }[];
  /** habitat-1 worlds: the walking paths found from the site to food and fresh water. */
  paths?: { food: HabitatPath; water: HabitatPath };
};

const landformName = (f: number) => Object.entries(LANDFORM).find(([, x]) => x === f)?.[0] ?? "none";
const foodBiomes = ["grassland", "forest", "floodplain", "coast", "plateau-grassland", "mountain-valley", "highland-forest"];

/** Tangent frame of a site: the canonical base heading projected (as `siteFrame`). */
function frameAt(face: Face, up: V) {
  const base: V = face === "N" || face === "S" ? [1, 0, 0] : [0, 1, 0];
  return normal(mix(base, 1, up, -dot(base, up)));
}

/**
 * Founder sites of a founders-1 world. Continents with fewer candidate
 * faces choose first; shared faces (E, F) only when no other face is left.
 */
export function founderSites(seed: number, radius: number, model: WorldModel, config: FoundersConfig = foundersConfig): FounderSite[] {
  const key = seed + "/" + radius + "/" + JSON.stringify(model) + "/" + JSON.stringify(config);
  const hit = cache.get(key);
  if (hit) return hit;
  if (radius < config.minRadius && model.habitat)
    throw new HabitatError({
      rule: "habitat-1",
      seed,
      radius,
      missing: [...continentIds],
      reasons: Object.fromEntries(continentIds.map((c) => [c, { radius: 1 }])),
      message: `habitat-1: no safe habitat at R${radius} (founders-1 needs a planetary radius of at least ${config.minRadius} m)`,
    });
  if (radius < config.minRadius)
    throw Error(`founders-1 needs a planetary radius of at least ${config.minRadius} m (the R${radius} relief is too steep for safe founder sites)`);
  const g = geography(seed, model.geography);
  const a = g.atlas;
  if (!a?.landform) throw Error("founders-1 needs a highland (continents-4/5) geography");
  const w = worldOf(radius, seed, model);
  const A = authority(w);
  const human = 0.275;
  const faceOf = (n: number) => region(point(n));
  const cells = a.continent.length;
  const cellFace: Face[] = [];
  for (let n = 0; n < cells; n++) cellFace.push(faceOf(n));
  const order = faces.filter((f) => !config.shared.includes(f)).concat(config.shared);

  const slopeAt = (v: V, forward: V) => {
    const side = cross(v, forward);
    const h0 = A.relief.sample(v).height;
    let worst = 0;
    for (const d of [forward, side, mix(forward, -1, side, 0), mix(side, -1, forward, 0)]) {
      const u = w.travel({ up: v, forward: d }, 1).up;
      worst = Math.max(worst, Math.abs(A.relief.sample(u).height - h0));
    }
    return (Math.atan(worst) * 180) / Math.PI;
  };
  /**
   * Share of a 1 m grid within `localArea` m of the site that a walker
   * reaches from the site by 1 m grid moves, each checked by the
   * authoritative `blocked` (slope, step, water, trunks, rocks, logs).
   */
  const reachableShare = (v: V, forward: V) => {
    const side = cross(v, forward);
    const R = config.localArea;
    const key = (x: number, y: number) => (x + R) * (2 * R + 1) + (y + R);
    const at = new Map<number, V | null>();
    const node = (x: number, y: number) => {
      const k = key(x, y);
      if (!at.has(k)) {
        const d = Math.hypot(x, y);
        const u = d ? w.travel({ up: v, forward: normal(mix(forward, y / d, side, x / d)) }, d).up : v;
        at.set(k, A.standable(u, human) ? u : null);
      }
      return at.get(k)!;
    };
    let total = 0;
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) if (Math.hypot(x, y) <= R) total++;
    const seen = new Set([key(0, 0)]);
    const queue: [number, number][] = [[0, 0]];
    for (let q = 0; q < queue.length; q++) {
      const [x, y] = queue[q];
      const from = node(x, y)!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (Math.hypot(nx, ny) > R || seen.has(key(nx, ny))) continue;
        const to = node(nx, ny);
        if (!to || A.blocked(from, to, human)) continue;
        seen.add(key(nx, ny));
        queue.push([nx, ny]);
      }
    }
    return seen.size / total;
  };

  type Check = Omit<FounderSite, "plateau" | "score" | "continent" | "face">;
  /** Rejection counts per continent or shared region (habitat-1 failure reports). */
  const why: Record<string, Rejections> = {};
  function check(continent: ContinentId, face: Face, v: V, want = config.founders[continent], tag: string = continent): Check | undefined {
    const no = (reason: string) => void reject((why[tag] ??= {}), reason);
    if (region(v) !== face) return no("face");
    // habitat-1: cheap necessary conditions first (a path is never shorter
    // than the straight line); the walking paths are measured last.
    if (model.habitat && (!foodNear(w, v, habitat1.foodSearch).length || !drinkNear(w, v, habitat1.waterSearch).length)) return no("no-food-or-water-nearby");
    const h = habitatAt(g, v);
    if (h.continent !== continent || h.landmass !== "continent") return no("continent");
    if (h.hazards.length) return no("hazard");
    if (!foodBiomes.includes(h.biome)) return no("biome");
    if (!A.standable(v, 0.4) || A.depth(v) > 0) return no("standable");
    const forward = frameAt(face, v);
    const slopeDeg = slopeAt(v, forward);
    if (slopeDeg > config.maxSlope) return no("slope");
    // The region's resource patches (plant +2 m, water −3 m along forward).
    for (const d of [2, -3]) {
      const u = w.travel({ up: v, forward }, d).up;
      if (region(u) !== face || !A.standable(u, 0.3) || A.blocked(v, u, human)) return no("clearance");
    }
    const side = cross(v, forward);
    const placed: { id: string; up: V; forward: V }[] = [];
    const avoid = [w.travel({ up: v, forward }, 2).up, w.travel({ up: v, forward }, -3).up];
    search: for (const ring of config.ring)
      for (let k = 0; k < 12; k++) {
        if (placed.length >= want) break search;
        const t = Math.PI / 2 + (k * Math.PI) / 6;
        const dir = normal(mix(forward, Math.cos(t), side, Math.sin(t)));
        const u = w.travel({ up: v, forward: dir }, ring);
        if (region(u.up) !== face || !A.standable(u.up, human) || A.blocked(v, u.up, human)) continue;
        if ([...avoid, ...placed.map((p) => p.up)].some((x) => w.distance(x, u.up) < 1.2)) continue;
        // Founders face the site (toward the food).
        const back = normal(mix(v, 1, u.up, -dot(v, u.up)));
        placed.push({ id: founderId(continent, placed.length), up: u.up, forward: back });
      }
    if (placed.length < want) return no("founder-spots");
    const reachable = reachableShare(v, forward);
    if (reachable < config.reachableShare) return no("connected-area");
    // habitat-1: walking paths (A*, authoritative blocking) to food and water.
    let paths: FounderSite["paths"];
    if (model.habitat) {
      const food = foodPath(w, v);
      if (!food) return no("food-path");
      const water = waterPath(w, v);
      if (!water) return no("water-path");
      paths = { food, water };
    }
    return { up: v, forward, landform: landformName(a!.landform![h.cell]), biome: h.biome, slopeDeg, reachable, founders: placed, ...(paths ? { paths } : {}) };
  }

  const taken = new Set<Face>();
  const sites: FounderSite[] = [];
  /**
   * Candidate spawn regions of a continent on one face, best first: the
   * best region, then the best one whose centre is outside the earlier
   * regions' neighbourhoods, up to `regionsPerFace`.
   */
  function* regionsOn(ci: number, face: Face, plateau: boolean) {
    const tried = new Set<number>();
    for (let k = 0; k < config.regionsPerFace; k++) {
      const r = spawnRegions(
        g,
        (n) => cellFace[n] === face && !tried.has(n) && (!plateau || a!.landform![n] === LANDFORM.plateau),
        true,
      )[ci];
      if (!r) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) tried.add(locate(point(r.cell, dx, dy)));
      yield r;
    }
  }
  /** The best safe site of a continent on a face (memoised). */
  const memo = new Map<string, FounderSite | null>();
  function siteOn(ci: number, face: Face, plateau: boolean): FounderSite | undefined {
    const k = ci + face + plateau;
    if (memo.has(k)) return memo.get(k) ?? undefined;
    const continent = continentIds[ci];
    let site: FounderSite | undefined;
    for (const r0 of regionsOn(ci, face, plateau)) {
      // The region's own cells only (a centre near a face edge may list
      // neighbours on another face); plateau cells only for a plateau site.
      const r = {
        ...r0,
        cells: r0.cells.filter((n) => cellFace[n] === face && (!plateau || a!.landform![n] === LANDFORM.plateau)),
      };
      let found: Check | undefined;
      spawnPoint(r, (v) => {
        if (plateau && a!.landform![locate(v)] !== LANDFORM.plateau) return false;
        return !!(found = check(continent, face, v));
      });
      if (found) {
        site = { continent, face, plateau, score: Math.round(r0.score * 1e6) / 1e6, ...found };
        break;
      }
    }
    memo.set(k, site ?? null);
    return site;
  }
  /**
   * Options per continent in preference order: plateau sites first for the
   * highland continent, non-shared faces before E and F. A depth-first
   * search gives every continent its own face (the first assignment in
   * this order that places all three); deterministic.
   */
  const prefs = continentIds.map((continent) =>
    (continent === config.highland ? [true, false] : [false]).flatMap((plateau) => order.map((face) => ({ face, plateau }))),
  );
  const pick: FounderSite[] = [];
  function assign(ci: number): boolean {
    if (ci === continentIds.length) return true;
    for (const o of prefs[ci]) {
      if (taken.has(o.face)) continue;
      const site = siteOn(ci, o.face, o.plateau);
      if (!site) continue;
      taken.add(o.face);
      pick.push(site);
      if (assign(ci + 1)) return true;
      pick.pop();
      taken.delete(o.face);
    }
    return false;
  }
  if (!assign(0)) {
    const missing = continentIds.filter((_, ci) => order.every((f) => !siteOn(ci, f, false)));
    if (model.habitat)
      throw new HabitatError({
        rule: "habitat-1",
        seed,
        radius,
        missing: missing.length ? missing : ["distinct faces"],
        reasons: why,
        message: "habitat-1: no safe founder habitat on " + (missing.join(", ") || "distinct faces for every continent"),
      });
    throw Error("founders-1: no safe founder site on " + (missing.join(", ") || "distinct faces for every continent"));
  }
  sites.push(...pick);
  sites.sort((x, y) => continentIds.indexOf(x.continent) - continentIds.indexOf(y.continent));
  // habitat-1: the shared regions (E, F: Nova, Fern and Deer) without a
  // founder group also need a safe habitat. Any continent with land on the
  // face, in continent order; Nova and Fern stand at the site, the deer
  // 2 m behind it (inside the checked −3 m patch segment).
  const shared: FounderSite[] = [];
  if (model.habitat) {
    const missing: string[] = [];
    for (const face of config.shared) {
      if (taken.has(face)) continue;
      let site: FounderSite | undefined;
      for (const [ci, continent] of continentIds.entries()) {
        for (const r0 of regionsOn(ci, face, false)) {
          const r = { ...r0, cells: r0.cells.filter((n) => cellFace[n] === face) };
          let found: Check | undefined;
          spawnPoint(r, (v) => !!(found = check(continent, face, v, 0, face)));
          if (found) {
            site = { continent, face, plateau: false, score: Math.round(r0.score * 1e6) / 1e6, ...found };
            break;
          }
        }
        if (site) break;
      }
      if (site) shared.push(site);
      else missing.push(face);
    }
    if (missing.length)
      throw new HabitatError({
        rule: "habitat-1",
        seed,
        radius,
        missing,
        reasons: Object.fromEntries(missing.map((f) => [f, why[f] ?? {}])),
        message: "habitat-1: no safe habitat for the NPCs of region " + missing.join(", "),
      });
  }
  if (cache.size > 16) {
    cache.clear();
    sharedCache.clear();
  }
  cache.set(key, sites);
  sharedCache.set(key, shared);
  return sites;
}
const cache = new Map<string, FounderSite[]>();
const sharedCache = new Map<string, FounderSite[]>();
/**
 * habitat-1 worlds: the safe site of a shared region (E or F) that holds no
 * founder group (Nova, Fern and Deer start there); undefined otherwise.
 */
export function sharedSite(seed: number, radius: number, model: WorldModel, face: Face, config: FoundersConfig = foundersConfig): FounderSite | undefined {
  if (!model.habitat) return;
  founderSites(seed, radius, model, config);
  const key = seed + "/" + radius + "/" + JSON.stringify(model) + "/" + JSON.stringify(config);
  return sharedCache.get(key)?.find((s) => s.face === face);
}

/** Founder ids a founders-1 world starts with (sorted). */
export const founderIds = (sites: FounderSite[]) => sites.flatMap((s) => s.founders.map((f) => f.id)).sort();
