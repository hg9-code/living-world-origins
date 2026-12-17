export type TargetInfo = Readonly<{
  material: 'plant' | 'animal' | 'unknown';
  entityClass: 'flora' | 'fauna' | 'humanoid' | 'inanimate';
  wouldIntentionallyHarm: boolean;
}>;
