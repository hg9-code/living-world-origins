export type TargetInfo = Readonly<{
  material: 'water' | 'plant' | 'animal' | 'unknown';
  entityClass: 'flora' | 'fauna' | 'humanoid' | 'inanimate';
  wouldIntentionallyHarm: boolean;
}>;
