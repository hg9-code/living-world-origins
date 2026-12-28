import { compassFeatures, compassSchema, type NavigationCompass } from './compass';

export interface DaggerLabel {
  tick: number;
  x: number[];
  compass: NavigationCompass;
  label: number;
  action: number;
  outcome: { accepted: boolean; blocked: boolean; done: boolean; moved: number; energy: number; headingDelta: number; reward: number };
}
export interface DaggerEpisode {
  fixture: { seed: number; founder: number; turn: number; distance: number };
  stage: string;
  ticks: number;
  rows: DaggerLabel[];
}

/** Validate causally paired records at the dataset boundary, keeping invalid fixtures empty. */
export function validateDaggerEpisodes(episodes: DaggerEpisode[], seeds: readonly number[], horizon: number) {
  const seen = new Set<string>();
  for (const episode of episodes) {
    const { fixture, rows, ticks } = episode;
    const id = JSON.stringify(fixture);
    if (!seeds.includes(fixture.seed) || seen.has(id) || episode.stage !== 'R1' ||
        !Number.isSafeInteger(ticks) || ticks < 0 || ticks > horizon || ticks !== rows.length)
      throw Error('Invalid DAgger episode grouping');
    seen.add(id);
    for (const [index, row] of rows.entries()) {
      const o = row.outcome;
      const valid = (a: number) => Number.isInteger(a) && a >= 0 && a < 5;
      if (row.tick !== index+1 || !valid(row.action) || !valid(row.label) || !Array.isArray(row.x) ||
          row.x.length !== 37 || row.x.some(x=>!Number.isFinite(x)) ||
          row.compass.schemaVersion !== compassSchema ||
          compassFeatures(row.compass).some((x,i)=>x !== row.x[26+i]) ||
          !o || o.done !== (index === ticks-1) || typeof o.accepted !== 'boolean' || typeof o.blocked !== 'boolean' ||
          ![o.moved,o.energy,o.headingDelta,o.reward].every(Number.isFinite) || o.moved < 0)
        throw Error('Invalid DAgger label or committed outcome');
    }
  }
}
