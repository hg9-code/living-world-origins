// TRAINING_WORKER role (Phase 12A.3-H1-P2P).
//
// The existing headless training pipeline (Phase 05 `Compute`: the pinned
// tabular-q-v1 checkpoint continued in a dedicated training worker, then
// evaluated against the incumbent on held-out seeds) runs on a non-voter
// peer at the primary host's request. A training worker never receives or
// writes world state: it has no consensus instance and no state transfer
// purpose is open to it. A result is a CANDIDATE: the primary checks its
// version and compatibility, shows the evaluation, and an operator must
// approve it explicitly. Approval records the candidate (hash, evaluation)
// in this browser; it does not change the live world, whose engine pins the
// approved Q1 policy (deploying a new policy would need a new versioned
// world rule replicated to every voter, which is not part of this phase).
import { Compute, compatible } from '../peer/jobs';
import { id as uuidv4 } from '../peer/fields';
import { pinned } from '../workers/protocol';
import type { WorldNode } from './node';

export type Candidate = { job: string; from: string; episodes: number; hash: string; steps: number; elapsedMs: number; review: unknown; checked: string; approved: boolean };
export const candidates: Candidate[] = [];
const requested = new Map<string, { to: string; episodes: number; at: number }>();
let busy = false;
let qText: string | null = null;
async function base() {
  qText ??= await (await fetch(import.meta.env.BASE_URL + 'models/q1.json')).text();
  return qText;
}

/** Trainer side: accept jobs from the primary host only, one at a time. */
export function startTrainer(node: WorldNode) {
  node.onTrain = (from, b) => {
    if (b.kind !== 'request') return;
    const link = node.links.get(from);
    const fromPrimary = node.frame?.p2p?.leader === from;
    let episodes = 0;
    try {
      const d = JSON.parse(b.detail);
      episodes = [32, 256].includes(d.episodes) && d.base === pinned ? d.episodes : 0;
    } catch {
      episodes = 0;
    }
    if (!link || !fromPrimary || !episodes || busy) {
      link?.send('TRAIN', { job: b.job, kind: 'reject', detail: busy ? 'busy' : !fromPrimary ? 'only the primary host may request training' : 'invalid request' });
      return;
    }
    busy = true;
    node.note(`training job ${b.job.slice(0, 8)}: ${episodes} episodes (isolated worker)`);
    void (async () => {
      try {
        const r = await new Compute(await base()).run(episodes, () => undefined);
        const hash = JSON.parse(r.text).sha256 as string;
        link.send('TRAIN', { job: b.job, kind: 'result', detail: JSON.stringify({ hash, steps: r.steps, elapsedMs: Math.round(r.elapsed), review: r.review, bytes: r.text.length }) });
        node.note(`training job ${b.job.slice(0, 8)} done: candidate ${hash.slice(0, 12)}`);
      } catch (e) {
        link.send('TRAIN', { job: b.job, kind: 'reject', detail: 'failed: ' + String((e as Error).message).slice(0, 200) });
      } finally {
        busy = false;
      }
    })();
  };
}

/** Primary side: request a job and collect candidates (never applied automatically). */
export function enableTrainingRequests(node: WorldNode) {
  node.onTrain = (from, b) => {
    const r = requested.get(b.job);
    if (!r || r.to !== from) return;
    requested.delete(b.job);
    if (b.kind === 'reject') return node.note(`training ${b.job.slice(0, 8)} rejected by ${from.slice(0, 8)}: ${b.detail}`);
    try {
      const d = JSON.parse(b.detail);
      const checked = typeof d.hash === 'string' && /^[a-f0-9]{64}$/.test(d.hash) && Number.isSafeInteger(d.steps) && d.steps >= r.episodes && d.steps <= 48 * r.episodes ? 'schema and counters valid; bytes not transferred (reproduce locally before deployment)' : 'invalid';
      candidates.push({ job: b.job, from, episodes: r.episodes, hash: d.hash, steps: d.steps, elapsedMs: d.elapsedMs, review: d.review, checked, approved: false });
      node.note(`candidate ${String(d.hash).slice(0, 12)} from ${from.slice(0, 8)} (${checked})`);
    } catch {
      node.note('training result unreadable');
    }
  };
}
export function requestTraining(node: WorldNode, to: string, episodes: 32 | 256) {
  if (node.role !== 'PRIMARY_HOST') throw Error('Only the primary host requests training');
  const l = node.links.get(to);
  if (!l || l.remoteWant !== 'trainer') throw Error('Not a training worker');
  const job = uuidv4();
  requested.set(job, { to, episodes, at: Date.now() });
  l.send('TRAIN', { job, kind: 'request', detail: JSON.stringify({ episodes, base: pinned }) });
  return job;
}
/** Explicit operator approval: records the candidate; the live world keeps its pinned policy. */
export function approve(job: string) {
  const c = candidates.find((x) => x.job === job);
  if (!c || c.checked === 'invalid') throw Error('No valid candidate');
  c.approved = true;
  return c;
}
export { compatible };
