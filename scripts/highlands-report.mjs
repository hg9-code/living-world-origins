// Highland statistics of continents-4 (Phase 12A.1R.2-OPT.4R, natural4): for
// each seed, the generation time, planet split (ocean / mountains+hills /
// plains; plateaus, mesas and valleys count as mountains+hills), land
// shares, per-continent highland shares (plateau, mesa count, meadow,
// valley), hydrology counts (rivers, streams, springs, headwaters,
// waterfalls, rapids, mouths, estuaries, tarn cells), the highest river
// level, the number of river links that run uphill (must be 0) and the
// highland biome areas. Deterministic.
//   node scripts/highlands-report.mjs [seeds=73,1,...,9] [geography=continents-4] > report.json
// (M1: geography continents-5 reports the broader CONTINENT_B plateaus.)
import { createServer } from "vite";

const seeds = (process.argv[2] ?? "73,1,2,3,4,5,6,7,8,9").split(",").map(Number);
const geographyId = process.argv[3] ?? "continents-4";
if (!["continents-4", "continents-5"].includes(geographyId)) throw Error("Unsupported geography " + geographyId);
const v = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const G = await v.ssrLoadModule("/src/biosphere/geography.ts");
const C = await v.ssrLoadModule("/src/biosphere/continents3.ts");
const E = await v.ssrLoadModule("/src/biosphere/ecosystems.ts");
await v.close();
const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const out = [];
for (const seed of seeds) {
  const t = performance.now();
  const g = G.geography(seed, geographyId);
  const a = g.atlas;
  const ms = performance.now() - t;
  const count = (f) => {
    let k = 0;
    for (let n = 0; n < a.hydro.length; n++) if (a.hydro[n] & f) k++;
    return k;
  };
  let maxLevel = 0,
    uphill = 0;
  for (let n = 0; n < a.hydro.length; n++)
    if (a.hydro[n] & C.HYDRO.river) {
      maxLevel = Math.max(maxLevel, a.level[n]);
      const d = a.down[n];
      if (d >= 0 && a.level[d] > a.level[n] + 1e-9) uphill++;
    }
  const habitats = E.cellHabitats(g);
  const biomes = {};
  for (let n = 0; n < habitats.length; n++)
    if (habitats[n].continent !== null) biomes[habitats[n].biome] = (biomes[habitats[n].biome] ?? 0) + a.area[n];
  out.push({
    seed,
    geography: geographyId,
    generationMs: Math.round(ms),
    valid: a.valid,
    ocean: round(a.ocean),
    mountainsAndHills: round(a.mountains),
    plains: round(a.plains),
    landShares: a.continents.map((c) => round(c.landShare, 3)),
    highlands: a.continents.map((c) => ({
      id: c.id,
      ...Object.fromEntries(Object.entries(c.highlands).map(([k, x]) => [k, typeof x === "number" ? round(x) : x])),
    })),
    hydrology: {
      riverCells: count(C.HYDRO.river),
      streams: count(C.HYDRO.stream),
      springs: count(C.HYDRO.spring),
      headwaters: count(C.HYDRO.headwater),
      waterfalls: count(C.HYDRO.waterfall),
      rapids: count(C.HYDRO.rapids),
      mouths: count(C.HYDRO.mouth),
      estuaries: count(C.HYDRO.estuary),
      tarnCells: count(C.HYDRO.tarn),
      maxRiverLevel: round(maxLevel, 2),
      uphillLinks: uphill,
    },
    highlandBiomes: Object.fromEntries(E.highlandBiomes.map((b) => [b, round(biomes[b] ?? 0)])),
  });
}
console.log(JSON.stringify(out, null, 1));
