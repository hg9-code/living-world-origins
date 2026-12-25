// reserve-1 (Phase 12A-S2R.1): finite emergency reserves.
//
// Each entity of a reserve-1 world receives one reserve when it is created
// (world creation, an animal's birth, or the one explicit migration that
// introduces the rule). A reserve is a remaining amount of need relief per
// need. It is used only in a critical state and only as much as brings the
// need back just past its threshold; it is never refilled: restoring a
// checkpoint, a host migration or a region transfer carries the remaining
// amounts unchanged, and the authority fence refuses any increase.
//
// Humanoid food stays plant-only (a carried nut ration) and the reserve's
// mass counts against the carry limit. Animals and deer hold bounded
// physiological reserves. Headless and deterministic.
import { reserve1, type ReserveTable } from "./rules";

export type Reserve = { food: number; water: number; energy: number };
export type ReserveUse = { need: "food" | "water" | "energy"; amount: number };

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Reserve profile of an entity: humanoid NPCs, deer actors, or an animal species. */
export function profileKind(entity: { id: string; species?: string; policy?: string }): string {
  if (entity.species) return entity.species;
  return entity.policy === "grazer" || /^Deer-/.test(entity.id) ? "deer" : "humanoid";
}
/** A newly created entity's reserve (its full profile). */
export function grantReserve(kind: string, table: ReserveTable = reserve1): Reserve {
  const p = table.profiles[kind];
  if (!p) throw Error("reserve-1: no profile for " + kind);
  return { food: p.food, water: p.water, energy: p.energy };
}
/**
 * A humanoid's reserve limited to the carry capacity left by what it
 * already carries (`freeKg`): water first (thirst kills sooner), then the
 * food ration; amounts are rounded down. Animals and deer are not limited.
 */
export function fitReserve(r: Reserve, kind: string, freeKg: number, table: ReserveTable = reserve1): Reserve {
  if (kind !== "humanoid") return r;
  const floor6 = (x: number) => Math.max(0, Math.floor(x * 1e6 + 1e-6) / 1e6);
  const water = floor6(Math.min(r.water, freeKg / table.waterKgPerNeed));
  const food = floor6(Math.min(r.food, (freeKg - water * table.waterKgPerNeed) / table.foodKgPerNeed));
  return { food, water, energy: r.energy };
}
/** Carried mass (kg) of a humanoid reserve: the nut ration and the water skin. */
export function reserveKg(r: Reserve | undefined, kind = "humanoid", table: ReserveTable = reserve1) {
  if (!r || kind !== "humanoid") return 0;
  return round6(r.food * table.foodKgPerNeed + r.water * table.waterKgPerNeed);
}
/** Schema and bounds of a stored reserve (never above the entity's profile). */
export function validReserve(r: unknown, kind: string, table: ReserveTable = reserve1): boolean {
  const p = table.profiles[kind];
  if (!p || !r || typeof r !== "object" || Object.keys(r).sort().join() !== "energy,food,water") return false;
  const o = r as Reserve;
  return (["food", "water", "energy"] as const).every((k) => Number.isFinite(o[k]) && o[k] >= 0 && o[k] <= p[k] + 1e-9 && round6(o[k]) === o[k]);
}
/**
 * Use a reserve in a critical state. `needs` are the entity's current
 * hunger, thirst and energy (0–1). Returns the relieved needs, the
 * remaining reserve and what was used (empty when nothing was critical or
 * the reserve is empty). Only the minimum amount is used: a need is
 * brought to its threshold minus `margin` (energy to its threshold plus
 * `margin`), or less when the reserve runs out.
 */
export function useReserve(
  r: Reserve,
  needs: { hunger: number; thirst: number; energy: number },
  table: ReserveTable = reserve1,
): { reserve: Reserve; hunger: number; thirst: number; energy: number; used: ReserveUse[] } {
  const out = { reserve: { ...r }, hunger: needs.hunger, thirst: needs.thirst, energy: needs.energy, used: [] as ReserveUse[] };
  if (needs.hunger >= table.hunger && r.food > 0) {
    const amount = round6(Math.min(r.food, needs.hunger - (table.hunger - table.margin)));
    if (amount > 0) {
      out.reserve.food = round6(r.food - amount);
      out.hunger = round6(needs.hunger - amount);
      out.used.push({ need: "food", amount });
    }
  }
  if (needs.thirst >= table.thirst && r.water > 0) {
    const amount = round6(Math.min(r.water, needs.thirst - (table.thirst - table.margin)));
    if (amount > 0) {
      out.reserve.water = round6(r.water - amount);
      out.thirst = round6(needs.thirst - amount);
      out.used.push({ need: "water", amount });
    }
  }
  if (needs.energy <= table.energy && r.energy > 0) {
    const amount = round6(Math.min(r.energy, table.energy + table.margin - needs.energy));
    if (amount > 0) {
      out.reserve.energy = round6(r.energy - amount);
      out.energy = round6(needs.energy + amount);
      out.used.push({ need: "energy", amount });
    }
  }
  return out;
}
/** True when `after` is nowhere larger than `before` (reserves never refill). */
export const notRefilled = (before: Reserve, after: Reserve) =>
  after.food <= before.food + 1e-9 && after.water <= before.water + 1e-9 && after.energy <= before.energy + 1e-9;
