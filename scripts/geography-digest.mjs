// Deterministic world-content digest (Phase 12A.1R.2-OPT.4): every cell kind
// at two ticks, the region resource sites, and relief samples at the cell
// centres, for one seed, world preset and radius. Used to prove that two
// processes (or hosts) generate the same geography and relief.
//   node scripts/geography-digest.mjs <seed> <world> <radius>
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

/** `m`: the geography, relief, authority and terrain modules. */
export function digestOf(m, seed, world, radius) {
  const model = m.models[world];
  if (!model) throw new Error("Unknown world " + world);
  const g = m.geography(seed, model.geography);
  const r = m.relief(seed, model.geography, model.terrain, radius);
  const h = createHash("sha256");
  const cells = 6 * m.size * m.size;
  for (let n = 0; n < cells; n++) h.update(g.kind(n, 0) + g.kind(n, 75) + ",");
  for (const f of ["E", "W", "N", "S", "F", "B"]) h.update(g.siteCell(f) + ":" + g.site(f).join(",") + ";");
  // continents-3: the atlas (continent, landmass, terrain class, hydrology).
  if (g.atlas)
    for (const k of ["continent", "landmass", "major", "terrain", "hydro"])
      h.update(Buffer.from(g.atlas[k].buffer, g.atlas[k].byteOffset, g.atlas[k].byteLength));
  // continents-4 (atlas-2): landforms and water levels too.
  if (g.atlas?.landform)
    for (const k of ["landform", "level"])
      h.update(Buffer.from(g.atlas[k].buffer, g.atlas[k].byteOffset, g.atlas[k].byteLength));
  const f64 = new Float64Array(5);
  const water = new Float64Array(3);
  for (let n = 0; n < cells; n += 3) {
    const s = r.sample([r.centres[n * 3] + 1e-3, r.centres[n * 3 + 1], r.centres[n * 3 + 2]]);
    f64.set([s.height, s.mountain, s.land, s.forest, s.moisture]);
    h.update(Buffer.from(f64.buffer));
    // relief-3: water surface, current and white water.
    if (s.water !== undefined) {
      water.set([s.water, s.current, s.fall]);
      h.update(Buffer.from(water.buffer));
    }
  }
  return world + ":" + seed + ":" + radius + ":" + h.digest("hex");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [seed = "73", world = "natural2", radius = "128"] = process.argv.slice(2);
  const { createServer } = await import("vite");
  const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
  const m = {
    ...(await v.ssrLoadModule("/src/biosphere/geography.ts")),
    ...(await v.ssrLoadModule("/src/biosphere/relief.ts")),
    ...(await v.ssrLoadModule("/src/biosphere/authority.ts")),
    ...(await v.ssrLoadModule("/src/biosphere/terrain.ts")),
  };
  await v.close();
  console.log(digestOf(m, Number(seed), world, Number(radius)));
}
