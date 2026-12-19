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
  type WorldModel,
} from '../biosphere/authority';
import { choices } from '../rl/policy';
import { pinned } from '../workers/protocol';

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
      /^(Nova|Scout[1-3]|Fern-[EF]|Deer-([EF]|[1-9]\d{0,9}))$/.test(a.id) &&
      vector(a.up) &&
      vector(a.forward) &&
      Math.abs(dot(a.up, a.forward)) < 1e-8 &&
      Number.isFinite(a.distance) &&
      a.distance >= 0,
  );
}
export function validateView(v: View, ecology = false) {
  check(
    exact(v, 'id tick epoch owner ambient stock actors') &&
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
  check(
    exact(r, 'id seed radius tick epoch owner ambient patches actors') &&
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
  r.patches.forEach((p, i) => {
    validatePatch(p);
    check(
      p.kind === canonical.patches[i].kind &&
        dot(p.up, canonical.patches[i].up) > 1 - 1e-10,
    );
  });
  const ids = new Set<string>();
  for (const a of r.actors) {
    pose(a);
    if (!ecology) check(!/^Deer-\d/.test(a.id));
    check(
      exact(
        a,
        'id policy up forward body vitals contacts action distance age memory previous meals' +
          (a.policy === 'survey' ? ' trail' : '') +
          (a.brain ? ' brain' : ''),
      ) &&
        !ids.has(a.id) &&
        (region(a.up) === r.id ||
          (departures && neighbours(r.id).includes(region(a.up)))),
    );
    ids.add(a.id);
    if (a.brain) {
      check(a.policy === pinned && /^(Fern-|Scout)/.test(a.id));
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
          : a.brain || a.id.startsWith('Fern')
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
  session: string;
  revision: number;
  regions: Region[];
  events: Migration[];
};
export type Snapshot = { data: string; hash: string };
/** The authoritative rules of a checkpoint; version 1 means legacy rules. */
export const planetModel = (p: Planet): WorldModel =>
  p.version === 2 && p.world ? p.world : legacyModel;
/** Continent records a world must carry (continents-3 only). */
export function expectedContinents(p: Planet) {
  const model = planetModel(p);
  if (model.geography !== 'continents-3') return undefined;
  const g = geography(p.regions[0].seed, model.geography);
  return continentRecords(g.atlas!);
}
export function validateWorld(p: Planet) {
  const continental =
    p.version === 2 && (p.world as WorldModel | undefined)?.geography === 'continents-3';
  check(
    exact(
      p,
      'version session revision regions events' +
        (p.life ? ' life' : '') +
        (p.version === 2 ? ' world' : '') +
        (continental ? ' continents' : ''),
    ) &&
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
  if (p.life) check(validLife(p.life, ids, first.tick));
  if (continental)
    check(JSON.stringify(p.continents) === JSON.stringify(expectedContinents(p)));

  for (const id of [
    'Nova',
    'Fern-E',
    'Fern-F',
    ...(p.life ? [] : ['Deer-E', 'Deer-F']),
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
