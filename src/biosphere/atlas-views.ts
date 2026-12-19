// Continent viewpoints and debug-overlay pixels for continents-3 worlds
// (Phase 12A.1R.2-OPT.4R). Headless: the browser turns the pixels into a
// texture; the evidence script uses the viewpoints. Presentation tooling
// only: nothing here touches the simulation or any NPC observation.
import { type V } from "../planet/geometry";
import { continentIds, HYDRO, MOUNTAINS, PLAINS } from "./continents3";
import { cellHabitats, spawnRegions, spawnSuitability, speciesAt } from "./ecosystems";
import type { Geography } from "./geography";
import { adjacent, locate, type Kind } from "./terrain";

export type ContinentView = {
  continent: string;
  name: "landscape" | "mountains" | "river" | "coastal-plain" | "forest" | "grassland" | "waterfall";
  /** Land cell to stand on, and the cell to look at. */
  stand: number;
  look: number;
  /** Look along the coast (diagonal to the sea) instead of at the cell. */
  along?: boolean;
};

const open = (k: Kind) => k === "grass" || k === "forest";

/**
 * Viewpoints of each continent (deterministic), by breadth-first search
 * over the continent's cells from its spawn region:
 * - landscape: the spawn cell, looking at the nearest mountains;
 * - mountains: open land three cells from the nearest ridge or cliff,
 *   looking at it;
 * - river / waterfall (rapids or falls): open land next to the nearest main
 *   river / steep reach at least three cells from the spawn cell;
 * - coastal-plain: a plains cell on the sea, looking along the coast;
 * - forest / grassland: a cell inside a patch of that biome at least four
 *   cells from the spawn cell, looking two cells further.
 */
export function continentViews(g: Geography): ContinentView[] {
  const a = g.atlas!;
  const hab = cellHabitats(g);
  const regions = spawnRegions(g);
  const kind = (n: number) => g.kind(n, 0);
  const out: ContinentView[] = [];
  continentIds.forEach((id, ci) => {
    const bfs = (from: number) => {
      const dist = new Map([[from, 0]]);
      const order = [from];
      for (let i = 0; i < order.length; i++)
        for (const m of adjacent(order[i]))
          if (!dist.has(m) && a.continent[m] === ci) {
            dist.set(m, dist.get(order[i])! + 1);
            order.push(m);
          }
      return { dist, order };
    };
    const start = regions[ci].cell;
    const { dist, order } = bfs(start);
    const far = (n: number, d: number) => dist.get(n)! >= d;
    const view = (name: ContinentView["name"], stand: number, look: number, along = false) =>
      out.push({ continent: id, name, stand, look, ...(along ? { along } : {}) });
    const ridge = order.find((n) => ["ridge", "cliff"].includes(kind(n)));
    const scree = order.find((n) => a.terrain[n] === MOUNTAINS && kind(n) === "scree");
    view("landscape", start, ridge ?? scree ?? adjacent(start)[0]);
    if (ridge !== undefined) {
      const near = bfs(ridge);
      const stand = near.order.find((n) => near.dist.get(n)! >= 3 && open(kind(n)));
      if (stand !== undefined) view("mountains", stand, ridge);
    }
    const nextTo = (pick: (m: number) => boolean, d: number, name: ContinentView["name"]) => {
      const m = order.find((n) => pick(n) && far(n, d) && adjacent(n).some((k) => open(kind(k))));
      if (m !== undefined) view(name, adjacent(m).find((k) => open(kind(k)))!, m);
    };
    nextTo((n) => !!(a.hydro[n] & HYDRO.main), 3, "river");
    nextTo((n) => !!(a.hydro[n] & (HYDRO.waterfall | HYDRO.rapids)), 3, "waterfall");
    const coast = order.find(
      (n) =>
        far(n, 2) &&
        a.terrain[n] === PLAINS &&
        open(kind(n)) &&
        adjacent(n).some((m) => kind(m) === "ocean" && !(a.hydro[m] & HYDRO.lake)),
    );
    if (coast !== undefined)
      view("coastal-plain", coast, adjacent(coast).find((m) => kind(m) === "ocean")!, true);
    for (const [name, biome] of [
      ["forest", "forest"],
      ["grassland", "grassland"],
    ] as const) {
      const n = order.find((x) => far(x, 4) && hab[x].biome === biome && adjacent(x).every((m) => hab[m].biome === biome));
      if (n === undefined) continue;
      const step = adjacent(n).find((m) => hab[m].biome === biome)!;
      view(name, n, adjacent(step).find((m) => m !== n && hab[m].biome === biome) ?? step);
    }
  });
  return out;
}

export const overlayModes = ["continents", "species", "spawn"] as const;
export type OverlayMode = (typeof overlayModes)[number];
const colours: Record<string, [number, number, number]> = {
  CONTINENT_A: [214, 92, 64],
  CONTINENT_B: [232, 196, 72],
  CONTINENT_C: [150, 96, 210],
};

/** Direction of an equirect pixel, matching three.js SphereGeometry UVs. */
export function pixelDirection(i: number, j: number, width: number, height: number): V {
  const phi = ((i + 0.5) / width) * 2 * Math.PI,
    theta = ((j + 0.5) / height) * Math.PI;
  return [-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)];
}

/**
 * RGBA equirect pixels of a debug overlay. 'continents': continent
 * membership on the continuous coastline (islands paler, mountains/hills
 * darker, rivers blue, rapids cyan, waterfalls white, lakes light blue).
 * 'species': species richness per cell (present and suitable species).
 * 'spawn': humanoid spawn suitability (0–1) with the spawn regions white.
 */
export function overlayPixels(g: Geography, mode: OverlayMode, width = 768, height = 384) {
  const a = g.atlas!;
  const px = new Uint8ClampedArray(width * height * 4);
  const spawn = mode === "spawn" ? spawnRegions(g) : [];
  const regionCells = new Set(spawn.flatMap((r) => r.cells));
  const suit = new Map<number, number>();
  const rich = new Map<number, number>();
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const v = pixelDirection(i, j, width, height);
      const n = locate(v);
      let c: [number, number, number, number] = [0, 0, 0, 0];
      if (mode === "continents") {
        const id = a.continentAt(v);
        if (a.hydro[n] & HYDRO.lake) c = [150, 200, 255, 200];
        else if (id) {
          const base = colours[id];
          const k = a.major[n] ? 1 : 1.25;
          const shade = a.terrain[n] === MOUNTAINS ? 0.62 : 1;
          c = [base[0] * shade * k, base[1] * shade * k, base[2] * shade * k, 165];
          const h = a.hydro[n];
          if (h & HYDRO.waterfall) c = [255, 255, 255, 255];
          else if (h & HYDRO.rapids) c = [90, 230, 255, 255];
          else if (h & HYDRO.river) c = [40, 110, 235, 235];
        }
      } else if (a.continent[n] >= 0) {
        if (mode === "species") {
          let r = rich.get(n);
          if (r === undefined) rich.set(n, (r = speciesAt(g, n).length));
          const t = Math.min(1, r / 7);
          c = [255 * (1 - t), 80 + 175 * t, 60 + 60 * t, r ? 220 : 120];
        } else {
          let s = suit.get(n);
          if (s === undefined) suit.set(n, (s = spawnSuitability(g, n)));
          c = regionCells.has(n) ? [255, 255, 255, 255] : s ? [255 * (1 - s), 255 * s, 40, 220] : [70, 40, 40, 170];
        }
      }
      px.set(c, (j * width + i) * 4);
    }
  return { width, height, pixels: px };
}

/** Plain-text legend of an overlay mode (for the page and the evidence). */
export function overlayLegend(g: Geography, mode: OverlayMode) {
  const a = g.atlas!;
  if (mode === "continents")
    return (
      a.continents
        .map((c) => `${c.id}: ${(c.landShare * 100).toFixed(1)} % đất, núi/đồi ${(c.mountains * 100).toFixed(0)} %`)
        .join(" · ") + ` · đại dương ${(a.ocean * 100).toFixed(1)} % · đỏ A, vàng B, tím C; tối = núi/đồi; xanh = sông; lục lam = ghềnh; trắng = thác`
    );
  if (mode === "species") return "Số loài có mặt và phù hợp mỗi ô (species-1): đỏ 0 → xanh lá 7+";
  return "Độ phù hợp spawn của người (0 đỏ → 1 xanh lá); trắng = vùng spawn đã chọn của mỗi lục địa";
}
