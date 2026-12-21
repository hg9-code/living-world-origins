// Authoritative simulation worker (Phase 12A.3-H1-P2P): the existing
// headless engine (terrain, collision, NPC decisions, wildlife, survival,
// physics) runs here, off the render thread. No DOM, WebGL or Three.js.
// It holds recent sealed snapshots by hash, advances them deterministically,
// verifies installs and produces render frames (views) on request.
// It also emits a steady pulse: dedicated workers keep their timers when the
// page is in the background, and the node measures how late pulses arrive
// (throttling or suspension is reported, never assumed away).
import { engine } from '../host/engine';
import { models, validModel, type WorldModel } from '../biosphere/authority';

type Req =
  | { op: 'init'; q1: string }
  | { op: 'create'; owner: string; seed: number; model: string; radius: number }
  | { op: 'load'; data: string; hash: string }
  | { op: 'advance'; hash: string }
  | { op: 'authority'; hash: string; owner: string }
  | { op: 'view'; hash: string }
  | { op: 'fork'; data: string; hash: string; owner: string }
  | { op: 'has'; hash: string }
  | { op: 'forget'; keep: string[] }
  | { op: 'ping' };
type Sim = Awaited<ReturnType<typeof engine>>;
let sim: Sim | undefined;
const held = new Map<string, string>(); // hash → data
const LIMIT = 24;
function hold(hash: string, data: string) {
  held.delete(hash);
  held.set(hash, data);
  while (held.size > LIMIT) held.delete(held.keys().next().value!);
}
function snap(hash: string) {
  const data = held.get(hash);
  if (!data) throw Error('missing state ' + hash.slice(0, 12));
  return { data, hash };
}
setInterval(() => postMessage({ pulse: performance.now() }), 50);

self.onmessage = async ({ data }: MessageEvent<{ id: number; req: Req }>) => {
  const { id, req } = data;
  const t0 = performance.now();
  try {
    let result: unknown;
    switch (req.op) {
      case 'init':
        sim ??= await engine(req.q1);
        result = true;
        break;
      case 'create': {
        const m = (models as Record<string, WorldModel>)[req.model];
        if (!m || !validModel(m)) throw Error('Unknown world rules ' + req.model);
        const s = await sim!.create(req.owner, req.seed, false, { model: m, radius: req.radius });
        hold(s.hash, s.data);
        result = { hash: s.hash, data: s.data, tick: JSON.parse(s.data).regions[0].tick, session: JSON.parse(s.data).session };
        break;
      }
      case 'load': {
        // Full validation: integrity hash, schema, physics fences (restore),
        // then the next tick's read-only caches (warm).
        await sim!.warm({ data: req.data, hash: req.hash });
        hold(req.hash, req.data);
        const p = JSON.parse(req.data);
        result = { tick: p.regions[0].tick, session: p.session };
        break;
      }
      case 'advance': {
        const next = await sim!.advance(snap(req.hash));
        hold(next.hash, next.data);
        result = { hash: next.hash, data: next.data };
        break;
      }
      case 'authority': {
        // New primary host: every region's owner and authority epoch change
        // (engine.transfer); no simulation time passes.
        const next = await sim!.transfer(snap(req.hash), req.owner);
        hold(next.hash, next.data);
        result = { hash: next.hash, data: next.data };
        break;
      }
      case 'fork': {
        // A backup becomes a NEW world (new session, owners, epochs): never a
        // second copy of a live world's identity.
        const s = await sim!.fork({ data: req.data, hash: req.hash }, req.owner);
        hold(s.hash, s.data);
        const p = JSON.parse(s.data);
        result = { hash: s.hash, data: s.data, tick: p.regions[0].tick, session: p.session };
        break;
      }
      case 'view': {
        const s = snap(req.hash);
        result = await sim!.view(s);
        break;
      }
      case 'has':
        result = held.has(req.hash);
        break;
      case 'forget': {
        const keep = new Set(req.keep);
        for (const h of [...held.keys()]) if (!keep.has(h) && held.size > 4) held.delete(h);
        result = held.size;
        break;
      }
      case 'ping':
        result = true;
        break;
    }
    postMessage({ id, ok: true, result, ms: performance.now() - t0 });
  } catch (e) {
    postMessage({ id, ok: false, error: String((e as Error)?.message ?? e), ms: performance.now() - t0 });
  }
};
