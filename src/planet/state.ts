import { validLife } from '../biosphere/check';
import { validateMind } from '../cognition/checkpoint';
import { createMind } from '../cognition/memory';
import {
  faces,
  region,
  neighbours,
  dot,
  SphericalWorld,
  type Face,
  type V,
} from './geometry';
import {
  initial,
  actor,
  type Region,
  type Actor,
  type Patch,
  type View,
} from './simulation';
import { exact, digest, uuid } from '../peer/wire';
import { geography } from '../biosphere/geography';
import { continentRecords } from '../biosphere/continents3';
import {
  legacyModel,
  scales,
  validModel,
  worldOf,
  type WorldModel,
} from '../biosphere/authority';
import { choices } from '../rl/policy';
import {
  faunaRecord,
  spawnWildlife,
  validFauna,
  validWild,
  wildMaxStep,
  wildlifeConfig,
  type Wild,
} from '../biosphere/wildlife';
import { populationRecords } from '../biosphere/populations';
import { founderIds, founderSites } from '../biosphere/founders';
import { pinned } from '../workers/protocol';
import { emptyTransport, type TransportRecord } from '../transport/vessels';
import { animalsAboard, validateTransport } from '../transport/check';
import {
  emptySurvival,
  validDeltas,
  validRecord,
  validSurvivor,
  type SurvivalRecord,
} from '../survival/record';
import { emptyMemory } from '../survival/forage';
import { survival1, type ForageRule } from '../survival/rules';
import { fitReserve, grantReserve, profileKind, reserveKg, validReserve } from '../survival/reserve';
import { carryKg } from '../survival/inventory';

export function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or stale region transition');
}
export const nat = (x: number) => Number.isSafeInteger(x) && x >= 0;
const unit = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
const vector = (v: V) =>
  Array.isArray(v) &&
  v.length === 3 &&
  v.every(Number.isFinite) &&
  Math.abs(dot(v, v) - 1) < 1e-8;
function pose(a: View['actors'][number]) {
  check(
    typeof a.id === 'string' &&
      /^(Nova|Scout[1-3]|Fern-[EF]|Kin-[ABC][1-3]|Deer-([EF]|[1-9]\d{0,9}))$/.test(a.id) &&
      vector(a.up) &&
      vector(a.forward) &&
      Math.abs(dot(a.up, a.forward)) < 1e-8 &&
      Number.isFinite(a.distance) &&
      a.distance >= 0,
  );
}
export function validateView(v: View, ecology = false) {
  check(
    exact(v, 'id tick epoch owner ambient stock actors' + (v.wildlife ? ' wildlife' : '') + (v.vessels ? ' vessels stores' : '') + (v.food ? ' food' : '')) &&
      (!v.food ||
        (Array.isArray(v.food) &&
          v.food.length <= 160 &&
          v.food.every((x) => Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' && x[0].length <= 24 && nat(x[1])))) &&
      faces.includes(v.id) &&
      nat(v.tick) &&
      nat(v.epoch) &&
      v.epoch > 0 &&
      uuid(v.owner) &&
      Number.isFinite(v.ambient) &&
      Array.isArray(v.stock) &&
      v.stock.length === 2 &&
      v.stock.every((x) => nat(x) && x <= 3) &&
      Array.isArray(v.actors) &&
      v.actors.length <= (ecology ? 20 : 8),
  );
  const ids = new Set<string>();
  for (const a of v.actors) {
    check(
      exact(a, 'id up forward distance action') &&
        choices.includes(a.action) &&
        !ids.has(a.id) &&
        region(a.up) === v.id,
    );
    pose(a);
    ids.add(a.id);
  }
  if (v.wildlife) {
    check(Array.isArray(v.wildlife) && v.wildlife.length <= wildlifeConfig.perRegion);
    for (const x of v.wildlife)
      check(
        exact(x, 'id species up forward alt speed climb state') &&
          validWild({ ...x, energy: 0, age: 0, home: x.up, homeAlt: 0, target: null }) &&
          !ids.has(x.id) &&
          (ids.add(x.id), true) &&
          region(x.up) === v.id,
      );
  }
  if (v.vessels) {
    check(Array.isArray(v.vessels) && v.vessels.length <= 16 && Array.isArray(v.stores) && v.stores!.length <= 32);
    for (const x of v.vessels)
      check(
        exact(x, 'id type up forward alt speed draft heel status energy durability payload passengers animals cargo') &&
          region(x.up) === v.id &&
          vector(x.up) &&
          vector(x.forward),
      );
  }
}
export function validatePatch(p: Patch) {
  check(
    exact(p, 'kind up stock') &&
      ['plant', 'water'].includes(p.kind) &&
      vector(p.up) &&
      nat(p.stock) &&
      p.stock <= 3,
  );
}
export function validateRegion(
  r: Region,
  departures = false,
  ecology = false,
  /** World rules: resource sites come from the geography (OPT.4). */
  model: WorldModel = legacyModel,
) {
  const wild = !!model.fauna;
  check(
    exact(r, 'id seed radius tick epoch owner ambient patches actors' + (wild ? ' wildlife' : '') + (model.transport ? ' vessels stores' : '') + (model.survival ? ' food biomass' : '')) &&
      faces.includes(r.id) &&
      nat(r.tick) &&
      nat(r.epoch) &&
      r.epoch > 0 &&
      uuid(r.owner) &&
      Number.isFinite(r.ambient) &&
      Array.isArray(r.actors) &&
      r.actors.length <= (ecology ? 20 : 8) &&
      Array.isArray(r.patches) &&
      r.patches.length === 2,
  );
  const w = new SphericalWorld(r.radius, r.seed);
  const canonical = initial(w, r.id, r.owner, model);
  // survival-1 (natural8): food and biomass deltas name real flora of this
  // region and stay within their sources' stock.
  if (model.survival) check(validDeltas(worldOf(r.radius, r.seed, model), r));
  r.patches.forEach((p, i) => {
    validatePatch(p);
    check(
      p.kind === canonical.patches[i].kind &&
        dot(p.up, canonical.patches[i].up) > 1 - 1e-10,
    );
  });
  if (wild) {
    check(Array.isArray(r.wildlife) && r.wildlife.length <= wildlifeConfig.perRegion);
    const seen = new Set<string>();
    for (const x of r.wildlife!)
      check(
        validWild(x) &&
          (x.hunger !== undefined) === !!model.diet &&
          (x.reserve !== undefined) === !!model.reserve &&
          !seen.has(x.id) &&
          (seen.add(x.id), true) &&
          (region(x.up) === r.id || (departures && neighbours(r.id).includes(region(x.up)))),
      );
  }
  const ids = new Set<string>();
  for (const a of r.actors) {
    pose(a);
    if (!ecology) check(!/^Deer-\d/.test(a.id));
    // Continental founders (M1) exist only in founders-1 worlds.
    if (!model.population) check(!/^Kin-/.test(a.id));
    check(
      exact(
        a,
        'id policy up forward body vitals contacts action distance age memory previous meals' +
          (a.policy === 'survey' ? ' trail' : '') +
          (a.brain ? ' brain' : '') +
          (model.survival ? ' carry forage' : '') +
          (model.reserve ? ' reserve' : ''),
      ) &&
        (!model.survival || validSurvivor(a, model.forage)) &&
        (!model.reserve ||
          (validReserve(a.reserve, profileKind(a)) &&
            carryKg(a.carry!) + reserveKg(a.reserve, profileKind(a)) <= survival1.carryKg + 1e-9)) &&
        !ids.has(a.id) &&
        (region(a.up) === r.id ||
          (departures && neighbours(r.id).includes(region(a.up)))),
    );
    ids.add(a.id);
    if (a.brain) {
      check(a.policy === pinned && /^(Fern-|Kin-|Scout)/.test(a.id));
      validateMind(a.brain, a.id, r.tick);
    }
    if (a.policy === 'survey') {
      const t = a.trail;
      check(
        a.id.startsWith('Scout') &&
          t &&
          exact(t, 'points returning') &&
          typeof t.returning === 'boolean' &&
          Array.isArray(t.points) &&
          t.points.length <= 32 &&
          t.points.every(
            (v) =>
              Array.isArray(v) &&
              v.length === 3 &&
              v.every(Number.isSafeInteger) &&
              Math.abs(Math.hypot(...v) - 100000) < 100,
          ),
      );
    }
    check(
      a.policy ===
        (a.id.startsWith('Deer')
          ? 'grazer'
          : a.brain || a.id.startsWith('Fern') || a.id.startsWith('Kin-')
            ? pinned
            : a.trail
              ? 'survey'
              : 'orbit') &&
        nat(a.age) &&
        nat(a.meals) &&
        choices.includes(a.action) &&
        Array.isArray(a.memory) &&
        a.memory.length <= 8 &&
        a.memory.every((x) => typeof x === 'string' && x.length <= 24) &&
        (a.previous === null ||
          (Number.isFinite(a.previous) && Math.abs(a.previous) <= Math.PI)),
    );
    const v = a.vitals,
      b = a.body;
    check(
      exact(v, 'health energy hunger thirst fatigue temperature') &&
        [v.health, v.energy, v.hunger, v.thirst, v.fatigue].every(unit) &&
        Number.isFinite(v.temperature) &&
        v.temperature >= 0 &&
        v.temperature <= 100,
    );
    check(
      exact(b, 'orientation direction speed balanced') &&
        Number.isFinite(b.orientation) &&
        [-1, 0, 1].includes(b.direction) &&
        [0, 2].includes(b.speed) &&
        typeof b.balanced === 'boolean' &&
        Array.isArray(a.contacts) &&
        a.contacts.length <= 3 &&
        a.contacts.every((x) =>
          ['ground', 'interaction', 'blocked'].includes(x),
        ),
    );
  }
}
export type Migration = {
  event: string;
  from: Face;
  to: Face;
  entity: string;
  tick: number;
};
export type Planet = {
  life?: import('../biosphere/population').Life;
  /**
   * 1: legacy world (fixture geography, cell terrain and collision rules).
   * 2: the world names its authoritative rules in `world` (Phase 12A.1R.2).
   */
  version: 1 | 2;
  world?: WorldModel;
  /**
   * Continents of a continents-3 world (OPT.4R): recorded at creation or
   * migration, verified against the seed on every restore.
   */
  continents?: import('../biosphere/continents3').ContinentRecord[];
  /** Wildlife record of a world with a fauna rule (OPT.4R highlands). */
  fauna?: import('../biosphere/wildlife').Fauna;
  /**
   * Continental populations of a natural4 world (OPT.4R highlands): one per
   * continent with its spawn region and founding humanoids; recomputed and
   * verified on every restore.
   */
  populations?: import('../biosphere/populations').PopulationRecord[];
  /** Maritime vehicles and cargo record (vessels-1 / cargo-1 worlds, M2). */
  transport?: TransportRecord;
  /** Survival record of a survival-1 world (natural8, S2): rule ids, counters and recent events. */
  survival?: SurvivalRecord;
  session: string;
  revision: number;
  regions: Region[];
  events: Migration[];
};
export type Snapshot = { data: string; hash: string };
/** The authoritative rules of a checkpoint; version 1 means legacy rules. */
export const planetModel = (p: Planet): WorldModel =>
  p.version === 2 && p.world ? p.world : legacyModel;
/**
 * Founding wildlife, the wildlife record and the continental populations of
 * a new world with a fauna rule (natural4). Deterministic from seed, radius
 * and rules; never touches actors.
 */
export function addWildlife(p: Planet) {
  const model = planetModel(p);
  const { seed, radius } = p.regions[0];
  const founders = spawnWildlife(worldOf(radius, seed, model));
  for (const r of p.regions) r.wildlife = [];
  for (const x of founders) p.regions[faces.indexOf(region(x.up))].wildlife!.push(x);
  p.fauna = faunaRecord(founders.length);
  p.populations = expectedPopulations(p);
}

/**
 * Empty vessel and cargo state of a world with transport rules
 * (natural6: vessels-1, M2; natural7: vessels-2 with plans and
 * reservations, M2R): no vessel, store or item exists until a command
 * creates it.
 */
export function addTransport(p: Planet) {
  p.transport = emptyTransport(planetModel(p).transport);
  for (const r of p.regions) {
    r.vessels = [];
    r.stores = [];
  }
}

/**
 * Grounded survival state of a new survival-1 world (natural8, S2): no
 * food or biomass delta (every plant is full), empty carries and foraging
 * memories, wildlife hunger and thirst, and the survival record. Vitals,
 * ids and minds are untouched.
 */
/**
 * reserve-1 (natural11): give every entity that has none its finite
 * reserve, once: at world creation, or by the one explicit migration that
 * introduces the rule. Entities that already hold a reserve keep its
 * remaining amounts (restore, host migration and region transfer never
 * call this).
 */
export function addReserves(p: Planet) {
  for (const r of p.regions) {
    // A humanoid's ration and water skin must fit in its carry (3 kg).
    for (const a of r.actors) a.reserve ??= fitReserve(grantReserve(profileKind(a)), profileKind(a), survival1.carryKg - carryKg(a.carry ?? []));
    for (const x of r.wildlife ?? []) x.reserve ??= grantReserve(x.species);
  }
  for (const v of p.regions.flatMap((r) => r.vessels ?? []))
    for (const x of v.animals) if (x.wild) x.wild.reserve ??= grantReserve(x.wild.species);
}
export function addSurvival(p: Planet, forage: ForageRule = "forage-1") {
  for (const r of p.regions) {
    r.food = [];
    r.biomass = [];
    for (const a of r.actors) {
      a.carry = [];
      a.forage = emptyMemory(forage === "forage-2");
    }
    for (const x of r.wildlife ?? []) {
      x.hunger = 0.2;
      x.thirst = 0.2;
    }
  }
  for (const v of p.regions.flatMap((r) => r.vessels ?? []))
    for (const x of v.animals) if (x.wild) Object.assign(x.wild, { hunger: 0.2, thirst: 0.2 });
  p.survival = emptySurvival(forage);
}
/**
 * Continental populations a natural4 world must carry: spawn regions from
 * the geography and the founders of the world's initial regions.
 */
const populationCache = new Map<string, ReturnType<typeof populationRecords>>();
export function expectedPopulations(p: Planet) {
  const model = planetModel(p);
  if (!model.fauna) return undefined;
  const { seed, radius } = p.regions[0];
  // Deterministic in seed, radius and rules (founder sites do not depend
  // on the owner), so computed once per world.
  const key = seed + '/' + radius + '/' + JSON.stringify(model);
  let records = populationCache.get(key);
  if (!records) {
    const w = new SphericalWorld(radius, seed);
    const founders = faces.flatMap((f) => initial(w, f, p.regions[0].owner, model).actors);
    records = populationRecords(geography(seed, model.geography), founders);
    if (populationCache.size > 16) populationCache.clear();
    populationCache.set(key, records);
  }
  return structuredClone(records);
}
const validPopulations = (p: Planet) =>
  JSON.stringify(p.populations) === JSON.stringify(expectedPopulations(p));

/** Continent records a world must carry (continents-3 and continents-4). */
export function expectedContinents(p: Planet) {
  const model = planetModel(p);
  if (!['continents-3', 'continents-4', 'continents-5'].includes(model.geography)) return undefined;
  const g = geography(p.regions[0].seed, model.geography);
  return continentRecords(g.atlas!);
}
export function validateWorld(p: Planet) {
  const geo = p.version === 2 ? (p.world as WorldModel | undefined)?.geography : undefined;
  const continental = geo === 'continents-3' || geo === 'continents-4' || geo === 'continents-5';
  const wild = p.version === 2 && !!(p.world as WorldModel | undefined)?.fauna;
  const shipping = p.version === 2 && !!(p.world as WorldModel | undefined)?.transport;
  const grounded = p.version === 2 && !!(p.world as WorldModel | undefined)?.survival;
  check(
    exact(
      p,
      'version session revision regions events' +
        (p.life ? ' life' : '') +
        (p.version === 2 ? ' world' : '') +
        (continental ? ' continents' : '') +
        (wild ? ' fauna populations' : '') +
        (shipping ? ' transport' : '') +
        (grounded ? ' survival' : ''),
    ) &&
      (!grounded || validRecord(p.survival!, (p.world as WorldModel).forage)) &&
      (p.version === 1 || (p.version === 2 && validModel(p.world))) &&
      (p.version === 1 ||
        Object.values(scales).includes(
          p.regions?.[0]?.radius as (typeof scales)[keyof typeof scales],
        )) &&
      uuid(p.session) &&
      nat(p.revision) &&
      Array.isArray(p.regions) &&
      p.regions.length === 6 &&
      Array.isArray(p.events) &&
      p.events.length <= 32,
  );
  const ids = new Set<string>(),
    first = p.regions[0];
  p.regions.forEach((r, i) => {
    validateRegion(r, false, !!p.life, planetModel(p));
    check(
      r.id === faces[i] &&
        r.tick === first.tick &&
        r.radius === first.radius &&
        r.seed === first.seed,
    );
    for (const a of r.actors) {
      check(!ids.has(a.id));
      ids.add(a.id);
    }
  });
  const model = planetModel(p);
  const founders = model.population ? founderIds(founderSites(first.seed, first.radius, model)) : [];
  if (p.life) check(validLife(p.life, ids, first.tick, 5 + founders.length));
  if (continental)
    check(JSON.stringify(p.continents) === JSON.stringify(expectedContinents(p)));
  if (wild) {
    check(validFauna(p.fauna!));
    let top = 0;
    for (const r of p.regions)
      for (const x of r.wildlife!) {
        check(!ids.has(x.id));
        ids.add(x.id);
        top = Math.max(top, Number(x.id.split('-')[1]));
      }
    // Animals carried in a vessel's hold keep their unique ids (M2).
    for (const x of animalsAboard(p)) {
      check(!ids.has(x.id));
      ids.add(x.id);
      top = Math.max(top, Number(x.id.split('-')[1]));
    }
    check(p.fauna!.next >= top);
    check(validPopulations(p));
  }
  if (shipping) validateTransport(p, neighbours);

  for (const id of [
    'Nova',
    'Fern-E',
    'Fern-F',
    ...(p.life ? [] : ['Deer-E', 'Deer-F', ...founders]),
  ])
    check(ids.has(id));
  for (const m of p.events)
    check(
      exact(m, 'event from to entity tick') &&
        (ids.has(m.entity) ||
          (p.life && /^Deer-([EF]|[1-9]\d*)$/.test(m.entity))) &&
        faces.includes(m.from) &&
        neighbours(m.from).includes(m.to) &&
        nat(m.tick) &&
        m.tick <= first.tick &&
        m.event === m.tick + '-' + m.entity,
    );
}
export class RegionSnapshotManager {
  async seal(p: Planet): Promise<Snapshot> {
    validateWorld(p);
    const data = JSON.stringify(p);
    check(data.length <= 64000);
    return { data, hash: await digest(data) };
  }
  async restore(s: Snapshot): Promise<Planet> {
    check(
      s &&
        typeof s.data === 'string' &&
        s.data.length <= 64000 &&
        s.hash === (await digest(s.data)),
    );
    const p = JSON.parse(s.data);
    validateWorld(p);
    return p;
  }
}
export interface Journal {
  save(s: Snapshot): Promise<void>;
  load(): Promise<Snapshot>;
}
export class PlanetStore implements Journal {
  constructor(private key: string) {}
  private async db() {
    return new Promise<IDBDatabase>((ok, fail) => {
      const q = indexedDB.open('origins-planet-v1', 1);
      q.onupgradeneeded = () => q.result.createObjectStore('commits');
      q.onsuccess = () => ok(q.result);
      q.onerror = () => fail(q.error);
      q.onblocked = () => fail(Error('Storage blocked'));
    });
  }
  async remove() {
    const db = await this.db();
    try {
      const store = db
        .transaction('commits', 'readwrite')
        .objectStore('commits');
      store.delete(this.key);
      store.delete(this.key + '-prior');
    } finally {
      db.close();
    }
  }
  async save(s: Snapshot) {
    const db = await this.db();
    try {
      await new Promise<void>((ok, fail) => {
        const tx = db.transaction('commits', 'readwrite'),
          store = tx.objectStore('commits'),
          prior = store.get(this.key);
        prior.onsuccess = () => {
          if (prior.result) store.put(prior.result, this.key + '-prior');
          store.put(s, this.key);
        };
        tx.oncomplete = () => ok();
        tx.onabort = () => fail(tx.error ?? Error('Storage quota'));
      });
    } finally {
      db.close();
    }
  }
  async load() {
    const db = await this.db();
    try {
      return await new Promise<Snapshot>((ok, fail) => {
        const q = db
          .transaction('commits')
          .objectStore('commits')
          .get(this.key);
        q.onsuccess = () =>
          q.result ? ok(q.result) : fail(Error('No snapshot'));
        q.onerror = () => fail(q.error);
      });
    } finally {
      db.close();
    }
  }
}
export type AuthorityEpoch = number;
export type RegionLease = Pick<Region, 'id' | 'owner' | 'epoch' | 'tick'>;
export type Health =
  | 'ACTIVE'
  | 'DEGRADED'
  | 'PAUSED'
  | 'RECOVERING'
  | 'TRANSFERRING'
  | 'UNAVAILABLE';
export class RegionAuthorityManager {
  static fence(r: Region, proposal: Region, peer: string) {
    check(
      r.owner === peer &&
        proposal.owner === peer &&
        proposal.id === r.id &&
        proposal.epoch === r.epoch &&
        proposal.tick === r.tick + 1 &&
        proposal.radius === r.radius &&
        proposal.seed === r.seed,
    );
    // Wildlife: the same entities (turnover and region crossings happen
    // after the fence), each displaced no further than its species can
    // move in one tick.
    check(!r.wildlife === !proposal.wildlife);
    if (r.wildlife) {
      check(proposal.wildlife!.length === r.wildlife.length);
      const w = new SphericalWorld(r.radius, r.seed);
      for (const [i, x] of proposal.wildlife!.entries()) {
        const b = r.wildlife[i];
        check(x.id === b.id && x.species === b.species && x.age === b.age + 1);
        // 1 mm: checkpoint positions are rounded to 1e-7 of the radius.
        check(w.distance(b.up, x.up) <= wildMaxStep(x.species) + 1e-3);
      }
    }
  }
  static eligible(
    o: {
      consent: boolean;
      slots: number;
      budget: number;
      ms: number;
      rtt: number;
      lag: number;
    },
    count: number,
  ) {
    return (
      o.consent &&
      o.slots === 1 &&
      o.budget >= 12000 &&
      o.ms > 0 &&
      o.ms * (count + 1) < 250 &&
      o.rtt < 1500 &&
      o.lag <= 2
    );
  }
}
export function migrate(next: Planet) {
  const tick = next.regions[0].tick,
    events: Migration[] = [];
  // Wildlife crossing a region boundary moves to the region that now
  // contains it (counted, not logged as NPC migration events).
  if (next.fauna) {
    const moving: Wild[] = [];
    for (const r of next.regions)
      r.wildlife = r.wildlife!.filter((x) => {
        if (region(x.up) === r.id) return true;
        moving.push(x);
        return false;
      });
    for (const x of moving) {
      next.regions[faces.indexOf(region(x.up))].wildlife!.push(x);
      next.fauna.crossings++;
    }
  }
  // Vessels crossing a region boundary move with everything aboard; their
  // passengers follow below as ordinary actor migrations (same direction,
  // so the same destination region), in the same atomic commit.
  if (next.transport) {
    const moving: NonNullable<Region['vessels']> = [];
    for (const r of next.regions)
      r.vessels = r.vessels!.filter((v) => {
        if (region(v.up) === r.id) return true;
        moving.push(v);
        return false;
      });
    for (const v of moving) {
      next.regions[faces.indexOf(region(v.up))].vessels!.push(v);
      next.transport.stats.crossings++;
    }
  }
  const incoming: { a: Actor; dest: Region }[] = [];
  for (const r of next.regions) {
    validateRegion(r, true, !!next.life, planetModel(next));
    r.actors = r.actors.filter((a) => {
      const to = region(a.up);
      if (to === r.id) return true;
      const m = {
        entity: a.id,
        from: r.id,
        to,
        tick,
        event: tick + '-' + a.id,
      };
      check(!next.events.some((e) => e.event === m.event));
      events.push(m);
      incoming.push({ a, dest: next.regions[faces.indexOf(to)] });
      return false;
    });
  }
  for (const { a, dest } of incoming) dest.actors.push(a);
  next.events = [...next.events, ...events].slice(-32);
  validateWorld(next);
  return events;
}
export class WorldRegionManager {
  private value: Planet;
  private snapshots = new RegionSnapshotManager();
  private busy = false;
  private generation = 0;
  constructor(
    public session: string,
    readonly coordinator: string,
    private store: Journal,
    w = new SphericalWorld(),
    readonly face: Face = 'F',
  ) {
    this.value = {
      version: 1,
      session,
      revision: 0,
      regions: faces.map((f) => initial(w, f, coordinator)),
      events: [],
    };
  }
  get state() {
    return structuredClone(this.value);
  }
  get tick() {
    return this.value.regions[0].tick;
  }
  invalidate() {
    this.generation++;
  }
  async transact(update: (next: Planet) => Promise<void> | void) {
    check(!this.busy);
    this.busy = true;
    try {
      const g = this.generation,
        next = this.state;
      next.revision++;
      await update(next);
      const sealed = await this.snapshots.seal(next);
      check(g === this.generation);
      // After the transaction begins, a successful durable decision wins over disconnect.
      await this.store.save(sealed);
      this.value = JSON.parse(sealed.data);
    } finally {
      this.busy = false;
    }
  }
  async assign(
    owner: string,
    prepare: (r: Region) => Promise<void> = async () => {},
  ) {
    await this.transact(async (p) => {
      const r = p.regions[faces.indexOf(this.face)];
      check(uuid(owner) && owner !== r.owner);
      r.owner = owner;
      r.epoch++;
      await prepare(structuredClone(r));
    });
  }
  async recover() {
    const p = await this.snapshots.restore(await this.store.load());
    check(
      p.session === this.session &&
        p.revision === this.value.revision &&
        JSON.stringify(p) === JSON.stringify(this.value),
    );
    await this.assign(this.coordinator);
  }
  async resume(p: Planet) {
    check(
      !this.busy &&
        p.regions[0].seed === this.value.regions[0].seed &&
        p.regions[0].radius === this.value.regions[0].radius,
    );
    this.session = p.session;
    this.value = structuredClone(p);
    await this.transact((n) => {
      for (const r of n.regions) {
        r.owner = this.coordinator;
        r.epoch++;
      }
    });
  }
  async restoreAsNew(source: Journal) {
    const p = await this.snapshots.restore(await source.load());
    const r = this.value.regions[0];
    check(
      this.tick === 0 &&
        this.value.revision <= 1 &&
        p.regions[0].radius === r.radius &&
        p.regions[0].seed === r.seed,
    );
    await this.transact((n) => {
      n.events = p.events;
      n.regions = p.regions.map((r) => ({
        ...r,
        owner: this.coordinator,
        epoch: r.epoch + 1,
      }));
    });
  }
  spawn(explore = false, cognitive = false, mobile = false) {
    return this.transact((p) => {
      const count = p.regions.flatMap((r) => r.actors).length - 4;
      check(count <= 3 && p.regions[0].owner === this.coordinator);
      const list = p.regions[0].actors;
      check(
        !explore ||
          (!list.some((a) => a.trail) &&
            !p.regions.some((r) => r.actors.some((a) => a.trail))),
      );
      list.push(
        actor(
          'Scout' + count,
          explore ? 'survey' : 'orbit',
          [1, 0, 0],
          [0, Math.sin(count * 0.38), Math.cos(count * 0.38)],
        ),
      );
      if (cognitive) {
        const b = list.at(-1)!;
        b.policy = pinned;
        b.brain = createMind(b.id, 'full', mobile ? 3 : 6, mobile ? 10 : 4);
        b.forward = [0, 1, 0];
        b.vitals = { ...b.vitals, hunger: 0.85 };
      }
      if (explore) {
        const scout = list.at(-1)!,
          w = new SphericalWorld(p.regions[0].radius, p.regions[0].seed);
        for (let i = 0; i < 26; i++) {
          const pose = w.travel(scout, w.radius * (i - 13) * 0.05);
          if (!w.terrain(pose.up).water) {
            Object.assign(scout, pose);
            break;
          }
        }
        scout.trail = { points: [], returning: false };
      }
    });
  }
}

// Explicit upgrade only. A Phase 08 actor has no prior cognitive records.
export function upgradeMinds(p: Planet, mobile = false) {
  for (const r of p.regions)
    for (const a of r.actors)
      if (a.policy === pinned && !a.brain)
        a.brain = createMind(a.id, 'full', mobile ? 3 : 6, mobile ? 10 : 4);
}
