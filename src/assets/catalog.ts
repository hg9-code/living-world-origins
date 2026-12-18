export type Lod = 'high' | 'medium' | 'low';
export type Vec = [number, number, number];
export type Collision =
  | { shape: 'capsule'; from: Vec; to: Vec; radius: number }
  | { shape: 'bounds'; padding: number };

export interface Asset {
  id: string;
  category: string;
  version: number;
  dimensions: Vec;
  lod: Record<
    Lod,
    { file: string; triangles: number; bytes: number; dimensions: Vec }
  >;
  materials: string[];
  collision: Collision | null;
  interaction: {
    candidate: boolean;
    anchors: Vec[];
    surfaceCandidates?: {
      kind: string;
      position: Vec;
      normal: Vec;
      limbOrigin: Vec;
      maxReach: number;
    }[];
  };
  animations: string[];
  unsupportedAnimations?: string[];
  source: string;
  license: string;
  seed: number;
}

export const assetRoot = import.meta.env.BASE_URL + 'assets/origins/';
