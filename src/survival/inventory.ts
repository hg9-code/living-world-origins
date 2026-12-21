// Carried food (Phase 12A-S2, survival-1): `Actor.carry`.
//
// A carried item is a cargo-1 entry (same shape, unit masses and item ids
// as stores and holds), owned by the carrier. Every unit is conserved: the
// transport record's totals count carried units too (src/transport/check.ts),
// a harvest creates units from a plant's stock, eating destroys them, and
// moving them to or from a store or hold keeps them.
//
// Limits: at most `survival1.carryKg` kg per carrier, at most 4 entries,
// plant food types only (cargo-1 has no animal-derived type).
import { cargoCatalog, type ItemType } from "../transport/catalog";
import type { CargoEntry } from "../transport/vessels";
import { edibleItems, survival1, type EdibleItem } from "./rules";

export const maxEntries = 4;
const round = (x: number) => Math.round(x * 1e6) / 1e6;
export const isEdible = (type: string): type is EdibleItem => (edibleItems as readonly string[]).includes(type);
export const carryKg = (carry: readonly CargoEntry[]) => round(carry.reduce((n, e) => n + e.kg, 0));
export const foodUnits = (carry: readonly CargoEntry[]) => carry.reduce((n, e) => n + (isEdible(e.type) ? e.qty : 0), 0);

/** Why `qty` units of `type` cannot join this carry (empty string: they can). */
export function refuseCarry(carry: readonly CargoEntry[], type: string, qty: number, reserveKg = 0): string {
  if (!(type in cargoCatalog.items)) return "unknown item " + type;
  if (!isEdible(type)) return "only plant food is carried";
  if (!Number.isSafeInteger(qty) || qty <= 0) return "invalid quantity";
  const kg = qty * cargoCatalog.items[type].kg;
  // reserve-1: the carried emergency ration and water skin count too.
  if (carryKg(carry) + reserveKg + kg > survival1.carryKg + 1e-9) return `carry limit ${survival1.carryKg} kg`;
  if (!carry.some((e) => e.type === type) && carry.length >= maxEntries) return "too many carried items";
  return "";
}
/**
 * Add units to a carry, merged into the carrier's entry of that type (its
 * item id is kept) or as a new entry with `newId()`. The caller checked
 * `refuseCarry`. Returns the entry.
 */
export function addCarry(carry: CargoEntry[], owner: string, type: ItemType, qty: number, newId: () => string): CargoEntry {
  const def = cargoCatalog.items[type];
  const e = carry.find((x) => x.type === type);
  if (e) {
    e.qty += qty;
    e.kg = round(e.qty * e.unitKg);
    return e;
  }
  const n: CargoEntry = { id: newId(), type, category: def.category, qty, unitKg: def.kg, kg: round(qty * def.kg), owner };
  carry.push(n);
  return n;
}
/** Remove units from a carry entry (the entry leaves when empty). Returns the units removed. */
export function removeCarry(carry: CargoEntry[], id: string, qty: number) {
  const i = carry.findIndex((x) => x.id === id);
  if (i < 0) return 0;
  const e = carry[i];
  const got = Math.min(qty, e.qty);
  e.qty -= got;
  e.kg = round(e.qty * e.unitKg);
  if (!e.qty) carry.splice(i, 1);
  return got;
}
/** The carried food entry an eater uses first: most nutrition per unit, ties by id. */
export function mealOf(carry: readonly CargoEntry[]): CargoEntry | undefined {
  return carry
    .filter((e) => isEdible(e.type) && e.qty > 0)
    .sort((a, b) => survival1.nutrition[b.type as EdibleItem] - survival1.nutrition[a.type as EdibleItem] || (a.id < b.id ? -1 : 1))[0];
}
/** Schema check of a carry (shape, masses, owner, limits). */
export function validCarry(carry: unknown, owner: string): boolean {
  if (!Array.isArray(carry) || carry.length > maxEntries) return false;
  const types = new Set<string>();
  for (const e of carry as CargoEntry[]) {
    if (!e || typeof e !== "object") return false;
    if (Object.keys(e).sort().join() !== "category,id,kg,owner,qty,type,unitKg") return false;
    if (!(e.type in cargoCatalog.items) || !isEdible(e.type) || types.has(e.type)) return false;
    types.add(e.type);
    const def = cargoCatalog.items[e.type];
    if (e.category !== def.category || e.unitKg !== def.kg || e.owner !== owner) return false;
    if (!/^Item-[1-9]\d*$/.test(e.id) || !Number.isSafeInteger(e.qty) || e.qty <= 0) return false;
    if (Math.abs(e.kg - e.qty * e.unitKg) > 1e-6) return false;
  }
  return carryKg(carry as CargoEntry[]) <= survival1.carryKg + 1e-9;
}
