// habitat-1 (Phase 12A-S2R.1): safe initial habitats.
//
// Host-side initialisation only. A spawn site of a habitat-1 world must, in
// addition to the founders-1 / wildlife-1 checks, have a walking path to an
// edible plant (within harvest reach) and to a fresh drinking bank, each no
// longer than the rule's limit. Paths come from the bounded A* `reach`
// (0.5 m grid, every step checked by the authoritative `blocked`), never
// from straight-line distance. When no site qualifies, creation fails with
// a structured report of the rejection reasons; no spawn is forced.
//
// No NPC learns any of this: sites, paths and candidates stay in the host.
import type { V } from "../planet/geometry";
import type { ModelWorld } from "./authority";
import { foodNear } from "../survival/resources";
import { drinkNear, reach } from "../survival/water";
import { habitat1, survival1, type HabitatTable } from "../survival/rules";

/** A walking path found from a site: its length (m) and the A* nodes expanded. */
export type HabitatPath = { metres: number; straight: number; expanded: number };
/** Rejection counts by reason (habitat, standable, slope, patches, founders, area, food-path, water-path, …). */
export type Rejections = Record<string, number>;
export type HabitatFailure = {
  rule: "habitat-1";
  seed: number;
  radius: number;
  /** What could not be placed: continents, shared regions (E, F) or species. */
  missing: string[];
  /** Rejections per continent, region or species. */
  reasons: Record<string, Rejections>;
  message: string;
};
/** Creation refused: no safe habitat. `report` is the structured failure. */
export class HabitatError extends Error {
  constructor(readonly report: HabitatFailure) {
    super(report.message);
    this.name = "HabitatError";
  }
}
export const reject = (r: Rejections, reason: string) => {
  r[reason] = (r[reason] ?? 0) + 1;
};

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Shortest walking path (of the nearest candidates) from `v` to an edible plant within harvest reach, or null. */
export function foodPath(w: ModelWorld, v: V, table: HabitatTable = habitat1): HabitatPath | null {
  const sources = foodNear(w, v, table.foodSearch)
    .map((s) => ({ s, d: w.distance(v, s.position) }))
    .sort((a, b) => a.d - b.d || (a.s.id < b.s.id ? -1 : 1))
    .slice(0, table.candidates);
  let best: HabitatPath | null = null;
  for (const { s, d } of sources) {
    if (best && d >= best.metres) break;
    const r = reach(w, v, s.position, survival1.harvestReach - 0.05, table.budget, table.foodPath);
    if (r.ok && r.metres! <= table.foodPath && (!best || r.metres! < best.metres)) best = { metres: round2(r.metres!), straight: round2(d), expanded: r.expanded };
  }
  return best;
}
/** Shortest walking path (of the nearest candidates) from `v` to a fresh drinking bank, or null. */
export function waterPath(w: ModelWorld, v: V, table: HabitatTable = habitat1, limit: number = table.waterPath, search: number = table.waterSearch): HabitatPath | null {
  const banks = drinkNear(w, v, search).slice(0, table.candidates);
  let best: HabitatPath | null = null;
  for (const b of banks) {
    if (best && b.metres >= best.metres) break;
    const r = reach(w, v, b.bank, 0.6, table.budget, limit);
    if (r.ok && r.metres! <= limit && (!best || r.metres! < best.metres)) best = { metres: round2(r.metres!), straight: round2(b.metres), expanded: r.expanded };
  }
  return best;
}
/** Fresh (gull: also salt) water within a bird's flight range of `v` (straight line: birds fly). */
export const birdWater = (w: ModelWorld, v: V, salt: boolean, table: HabitatTable = habitat1) => drinkNear(w, v, table.birdWater, salt).length > 0;
