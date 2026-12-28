import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function examineReplay(payload) {
  const { data } = payload;
  assert.equal(sha(data), payload.sha256, 'Replay checksum');
  assert.equal(data.schema, 'o3-ticks-1');
  for (const key of ['checkpointHash','parameters']) assert.match(data[key], /^[a-f0-9]{64}$/);
  for (const key of ['id','observation','memory','action','reward']) assert.equal(typeof data.policy[key], 'string');
  assert.ok(data.records.length > 0);
  return data.records.map(record => {
    const id = { seed: record.seed, fixture: record.kind, founder: record.founder };
    if (record.rejection) return { ...id, classification: 'INVALID_FIXTURE', reason: record.rejection };
    const { trace, audit } = record;
    assert.ok(Array.isArray(trace) && trace.length > 0 && trace.length <= 40);
    assert.match(record.initial.hash, /^[a-f0-9]{64}$/);
    let metres = 0, energy = 0, visible = 0, remembered = 0, unseen = 0, blocked = 0, reversals = 0, away = 0;
    let last = audit.initialDistance, min = last, bestTick = 0, intoMemory = 0, blockedRun = 0, maxBlockedRun = 0;
    const rewards = {};
    const actions = {};
    for (const [i, row] of trace.entries()) {
      assert.equal(row.tick, i + 1);
      assert.match(row.audit.hash, /^[a-f0-9]{64}$/);
      assert.ok(['WALK_FORWARD','TURN_LEFT','TURN_RIGHT','STOP','REST'].includes(row.decision.action));
      assert.equal(row.decision.value, row.decision.values[['WALK_FORWARD','TURN_LEFT','TURN_RIGHT','STOP','REST'].indexOf(row.decision.action)]);
      assert.ok(Number.isFinite(row.audit.distance) && row.audit.distance >= 0);
      assert.ok(Number.isFinite(row.displacement) && row.displacement >= 0);
      assert.ok(Math.abs(Object.values(row.rewardParts).reduce((sum,value) => sum + value, 0) - row.reward) < 1e-9, 'Reward reconciliation');
      assert.ok(!Object.hasOwn(row.observation,'audit') && !Object.hasOwn(row.observation,'goal'));
      for (const [key,value] of Object.entries(row.rewardParts)) rewards[key] = (rewards[key] ?? 0) + value;
      actions[row.decision.action] = (actions[row.decision.action] ?? 0) + 1;
      metres += row.displacement;
      energy += row.energy;
      blocked += Number(!row.accepted);
      blockedRun = row.accepted ? 0 : blockedRun + 1;
      maxBlockedRun = Math.max(maxBlockedRun, blockedRun);
      reversals += Number(i > 0 && row.yaw !== 0 && row.yaw === -trace[i-1].yaw);
      away += Number(row.displacement > 0 && row.audit.distance > last + 0.001);
      visible += Number(row.observation.cue.status === 'VISIBLE_GOAL');
      remembered += Number(row.observation.cue.status === 'REMEMBERED_GOAL');
      unseen += Number(row.decision.unseen);
      if (row.observation.cue.status === 'REMEMBERED_GOAL') intoMemory += last - row.audit.distance;
      last = row.audit.distance;
      if (last < min - 0.000001) { min = last; bestTick = i + 1; }
    }
    const first = trace.some(r => r.audit.second);
    const second = trace.some(r => r.audit.adjusted);
    const success = trace.some(r => r.audit.success);
    const progress = audit.initialDistance - last;
    const classification = success ? 'PASS' : !visible ? 'GOAL_NEVER_OBSERVED' :
      maxBlockedRun >= 3 ? 'BLOCKED_ACTION_LOOP' : record.loops >= 4 && progress < 0.3 ? 'DETOUR_LOOP' :
      !first ? 'FIRST_OBSTACLE_FAILED' : !second ? 'SECOND_OBSTACLE_FAILED' :
      progress > 0.2 ? 'TIMEOUT_WITH_PROGRESS' : 'TIMEOUT_NO_PROGRESS';
    return { ...id, classification, visible, remembered, unseen, first, second, success, initial: audit.initialDistance,
      final: last, minimum: min, bestTick, progress, metres, blocked, maxBlockedRun, collisionRate: blocked / trace.length,
      reversals, away, loops: record.loops, energyPerMetre: metres ? energy / metres : null, progressDuringRecall: intoMemory,
      actions, rewards };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, target] = process.argv.slice(2);
  const start = performance.now();
  const result = examineReplay(JSON.parse(readFileSync(source, 'utf8')));
  const output = { analysisMs: performance.now() - start, result };
  if (target) writeFileSync(target, JSON.stringify(output, null, 2) + '\n');
  console.log(JSON.stringify(output, null, 2));
}
