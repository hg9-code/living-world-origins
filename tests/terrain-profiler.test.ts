import { describe, expect, it } from "vitest";
import * as T from "three";
import { terrainTiles } from "../src/biosphere/mesh";
import { terrainProfiler } from "../src/biosphere/terrain-profiler";
import { worldOf, naturalModel, legacyModel } from "../src/biosphere/authority";

// Phase 12A.1R.2-OPT.1: profiling is observation only. The same camera
// path must produce byte-identical terrain with the profiler on and off.
function snapshot(model: typeof legacyModel, profile: boolean) {
  terrainProfiler.reset(true);
  if (profile) terrainProfiler.enable();
  else terrainProfiler.disable();
  // Deterministic clock: geomorph progress (OPT.3) must not depend on how
  // long a profiled frame takes.
  let t = 0;
  const tiles = terrainTiles(worldOf(32, 73, model), {
    resolution: 16,
    budget: Infinity,
    cache: 8,
    now: () => (t += 16),
  });
  const camera = new T.Vector3(0.12, 0.31, 0.94)
    .normalize()
    .multiplyScalar(1.05);
  for (let i = 0; i < 3; i++) tiles.select(camera, 0, 3);
  const meshes = tiles.group.children as T.Mesh[];
  const hash = meshes
    .map((m) => {
      const p = m.geometry.getAttribute("position").array as Float32Array;
      const c = m.geometry.getAttribute("color").array as Float32Array;
      let h = 0;
      for (const v of [...p, ...c]) h = (h * 31 + Math.round(v * 1e6)) | 0;
      return JSON.stringify(m.userData) + ":" + p.length + ":" + h;
    })
    .sort();
  const stats = tiles.stats();
  const summary = terrainProfiler.summary();
  tiles.dispose();
  terrainProfiler.disable();
  return { hash, stats, summary };
}

describe("terrain profiler", () => {
  for (const [name, model] of [
    ["legacy", legacyModel],
    ["natural", naturalModel],
  ] as const)
    it(`does not change ${name} terrain geometry or LOD decisions`, () => {
      const off = snapshot(model, false);
      const on = snapshot(model, true);
      expect(on.hash).toEqual(off.hash);
      expect(on.stats.shown).toBe(off.stats.shown);
      expect(on.stats.builds).toBe(off.stats.builds);
      expect(on.stats.triangles).toBe(off.stats.triangles);
      // Off records nothing; on records every build stage.
      expect(Object.keys(off.summary.stages)).toEqual([]);
      expect(on.summary.stages["build.total"].count).toBe(on.stats.builds);
      for (const stage of ["sample", "index", "normals", "material", "water"])
        expect(on.summary.stages["build." + stage].count).toBe(on.stats.builds);
    });

  it("returns live byte accounting to zero after dispose", () => {
    const r = snapshot(naturalModel, true);
    expect(r.summary.peakBytes).toBeGreaterThan(0);
    expect(terrainProfiler.liveBytes).toBe(0);
  });

  it("summarises with p95 only when there are enough samples", () => {
    terrainProfiler.reset(true);
    terrainProfiler.enable();
    for (let i = 1; i <= 10; i++) terrainProfiler.record("x", i);
    expect(terrainProfiler.summary().stages.x.p95).toBeNull();
    for (let i = 11; i <= 40; i++) terrainProfiler.record("x", i);
    const s = terrainProfiler.summary().stages.x;
    expect([s.count, s.min, s.max, s.median]).toEqual([40, 1, 40, 21]);
    expect(s.p95).toBe(39);
    terrainProfiler.disable();
    terrainProfiler.record("y", 1);
    expect(terrainProfiler.summary().stages.y).toBeUndefined();
  });
});
