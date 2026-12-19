// Phase 12A.1R.2-OPT.4: level-independent terrain material. The same
// surface point gets the same colour and splat weights from every patch
// that contains it (same level, 2:1 mixed level, cube-face edge, corner),
// and a finer patch's odd border vertices morph to the coarser side's
// interpolation. The OPT.3 builder arrays are measured alongside to show
// the seams this removes.
import { describe, expect, it } from "vitest";
import { models } from "../src/biosphere/authority";
import { faceCoordinates, fromFace } from "../src/biosphere/flora";
import { buildPatch } from "../src/biosphere/patch-build";
import { buildMaterial, materialRule } from "../src/biosphere/patch-material";
import { relief } from "../src/biosphere/relief";
import { measureSeams } from "../scripts/material-seams.mjs";

const m = { relief, models, buildPatch, buildMaterial, fromFace, faceCoordinates, materialRule };
const u8 = 1 / 255;

describe("level-independent material", () => {
  for (const [world, radius] of [
    ["natural", 32],
    ["natural2", 128],
  ] as const)
    it(`matches at shared boundaries (${world}, R ${radius})`, () => {
      const r = measureSeams(m, world, radius);
      for (const k of ["sameLevel", "mixedLevel", "faceEdge", "corner"] as const) {
        expect(r[k].shared, k).toBeGreaterThan(3);
        expect(r[k].colour, k).toBeLessThanOrEqual(1 / 65535);
        expect(r[k].splat, k).toBeLessThanOrEqual(u8);
      }
      // Morph targets: the coarse side's interpolation, within packing.
      expect(r.mixedLevel.morphTargetVsInterpolation).toBeLessThanOrEqual(u8);
      // The OPT.3 grid-dependent arrays disagree at the same boundaries.
      expect(r.sameLevel.oldColour + r.mixedLevel.oldColour).toBeGreaterThan(0.01);
    });

  it("does not modify the builder output", () => {
    const g = relief(73, "continents-1");
    const input = { face: "F" as const, a0: -0.5, a1: 0, b0: 0, b1: 0.5, res: 8, radius: 32 };
    const a = buildPatch(g, input);
    let samples: Parameters<typeof buildMaterial>[2] = [];
    const b = buildPatch(g, input, undefined, (s) => (samples = s));
    expect(b).toEqual(a);
    const mat = buildMaterial(g, input, samples);
    const n = a.position.length / 3;
    expect(mat.color.length).toBe(n * 3);
    expect(mat.splatA.length).toBe(n * 4);
    expect(mat.morphSplatB.length).toBe(n * 2);
    // Deterministic.
    expect(buildMaterial(g, input, samples)).toEqual(mat);
  });
});
