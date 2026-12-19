// Continental populations of a natural4 world (OPT.4R highlands).
//
// Each continent holds an independent population: its own spawn region
// (ecosystems-2 suitability: plains, plateau grasslands, highland valleys;
// never cliffs or ridges), its founding humanoids (the actors whose region
// site lies on that continent) and its founding wildlife. The record is
// derived from the world rules and the founders, so a restore recomputes and
// compares it; NPC identity and memory are never touched by it.
//
// Policies never see this record: it is host-side planning and reporting
// data, like the continent records.
import type { V } from "../planet/geometry";
import { continentIds, type ContinentId } from "./continents3";
import { continentAt, spawnRegions } from "./ecosystems";
import type { Geography } from "./geography";

export type PopulationRecord = {
  continent: ContinentId;
  /** Spawn region centre cell and direction (rounded). */
  cell: number;
  up: V;
  score: number;
  /** Suitable cells of the spawn region. */
  cells: number;
  /** Founding humanoid and grazer actor ids on this continent. */
  founders: string[];
};

const round = (x: number) => Math.round(x * 1e7) / 1e7;

/** Populations of a continents-4 world from its geography and founder sites. */
export function populationRecords(g: Geography, founders: { id: string; up: V }[]): PopulationRecord[] {
  const spawn = spawnRegions(g);
  return continentIds.map((id, ci) => {
    const r = spawn[ci];
    return {
      continent: id,
      cell: r.cell,
      up: [round(r.up[0]), round(r.up[1]), round(r.up[2])] as V,
      score: round(r.score),
      cells: r.cells.length,
      founders: founders
        .filter((f) => continentAt(g, f.up) === id)
        .map((f) => f.id)
        .sort(),
    };
  });
}
