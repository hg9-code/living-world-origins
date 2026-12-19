/** Types for material-seams.mjs (imported by tests/terrain-material.test.ts). */
export type SeamStats = {
  shared: number;
  oldColour: number;
  oldSplat: number;
  colour: number;
  splat: number;
};
export function measureSeams(
  modules: Record<string, unknown>,
  world?: string,
  radius?: number,
  seed?: number,
): {
  world: string;
  radius: number;
  seed: number;
  res: number;
  materialRule: string;
  sameLevel: SeamStats;
  mixedLevel: SeamStats & { morphTargetVsInterpolation: number };
  faceEdge: SeamStats & { faces: string };
  corner: SeamStats & { faces: string };
};
