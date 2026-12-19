// Three-continent statistics (Phase 12A.1R.2-OPT.4R): for each seed, the
// generation time, layout attempt, planet shares (ocean, lakes, mountains/
// hills, plains), per-continent land shares, faces, terrain, forest,
// grassland, hydrology counts, ecosystem summaries, species distribution,
// spawn regions, isolated valleys and face-edge alignment. Deterministic.
//   node scripts/continents-report.mjs [seeds=73,1,...,9] > report.json
import { createServer } from "vite";

const seeds = (process.argv[2] ?? "73,1,2,3,4,5,6,7,8,9").split(",").map(Number);
const v = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { continents3 } = await v.ssrLoadModule("/src/biosphere/continents3.ts");
const E = await v.ssrLoadModule("/src/biosphere/ecosystems.ts");
const { adjacent, point } = await v.ssrLoadModule("/src/biosphere/terrain.ts");
const { region } = await v.ssrLoadModule("/src/planet/geometry.ts");
const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const out = [];
for (const seed of seeds) {
  const t0 = performance.now();
  const g = continents3(seed);
  const ms = performance.now() - t0;
  const a = g.atlas;
  // Coastline links on cube-face edges against all links on face edges.
  let coast = 0,
    coastEdge = 0,
    links = 0,
    linksEdge = 0;
  for (let n = 0; n < a.continent.length; n++)
    for (const m of adjacent(n)) {
      if (m < n) continue;
      const edge = region(point(n)) !== region(point(m));
      links++;
      if (edge) linksEdge++;
      if ((a.continent[n] < 0) !== (a.continent[m] < 0)) {
        coast++;
        if (edge) coastEdge++;
      }
    }
  // Isolated valleys: connected inland plains areas (no coast cell) of at
  // least three cells, enclosed by mountains/hills, per continent.
  const valleys = [0, 0, 0];
  {
    const seen = new Uint8Array(a.continent.length);
    for (let n = 0; n < a.continent.length; n++) {
      if (seen[n] || a.continent[n] < 0 || a.terrain[n] !== 1) continue;
      const stack = [n];
      seen[n] = 1;
      let cells = 0,
        coastal = false;
      while (stack.length) {
        const m = stack.pop();
        cells++;
        for (const k of adjacent(m)) {
          if (a.continent[k] < 0) coastal = true;
          else if (a.terrain[k] === 1 && !seen[k]) {
            seen[k] = 1;
            stack.push(k);
          }
        }
      }
      if (!coastal && cells >= 3) valleys[a.continent[n]]++;
    }
  }
  const t1 = performance.now();
  const eco = E.ecosystemSummary(g);
  const dist = E.speciesDistribution(g);
  const spawn = E.spawnRegions(g);
  const ecoMs = performance.now() - t1;
  out.push({
    seed,
    generationMs: round(ms, 1),
    ecosystemMs: round(ecoMs, 1),
    attempt: a.attempt,
    valid: a.valid,
    ocean: round(a.ocean),
    lakes: round(a.lakes),
    mountains: round(a.mountains),
    plains: round(a.plains),
    coastOnFaceEdges: round(coast ? coastEdge / coast : 0),
    linksOnFaceEdges: round(linksEdge / links),
    continents: a.continents.map((c, i) => ({
      id: c.id,
      landShare: round(c.landShare),
      majorShare: round(c.major / c.area),
      faces: c.faces,
      islands: c.islands,
      mountains: round(c.mountains, 3),
      plains: round(c.plains, 3),
      forest: round(c.forest, 3),
      grassland: round(c.grassland, 3),
      rivers: c.rivers,
      isolatedValleys: valleys[i],
      rainfall: round(eco[i].rainfall, 3),
      temperatureC: round(eco[i].temperatureC, 1),
      plantAbundance: round(eco[i].plantAbundance, 3),
      biomes: Object.fromEntries(Object.entries(eco[i].biomes).map(([k, x]) => [k, round(x, 3)])),
      hazards: Object.fromEntries(Object.entries(eco[i].hazards).map(([k, x]) => [k, round(x, 3)])),
      species: eco[i].species,
      spawn: { cell: spawn[i].cell, score: round(spawn[i].score, 3), cells: spawn[i].cells.length },
    })),
    species: dist.map((d) => ({
      id: d.id,
      simulation: d.simulation,
      cells: Object.fromEntries(d.continents.map((c) => [c.continent, c.present ? c.cells : null])),
    })),
  });
}
await v.close();
console.log(JSON.stringify({ format: "continents-report-1", geography: "continents-3", seeds: out }, null, 1));
