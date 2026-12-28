import { createHash } from 'node:crypto';
import { test, expect } from 'vitest';
import { examineReplay } from '../scripts/o3-replay-analysis.mjs';

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
test('replay measurements reconcile and failure labels exclude unavailable fixtures', () => {
  const hash = '1'.repeat(64);
  const data = { schema: 'o3-ticks-1', checkpointHash: hash, parameters: hash,
    policy: { id: 'test', observation: 'local', memory: 'private', action: 'motor', reward: 'components' },
    records: [{ seed: 1, kind: 'O3-A', rejection: 'SEARCH_BUDGET_EXHAUSTED' },
      { seed: 2, kind: 'O3-B', initial: { hash }, audit: { initialDistance: 1 }, trace: [{
        tick: 1, observation: { cue: { status: 'REMEMBERED_GOAL' } },
        decision: { action: 'WALK_FORWARD', value: 1, values: [1,0,0,0,0] },
        accepted: true, displacement: 0.1, yaw: 0, energy: 0.01,
        reward: 0.2, rewardParts: { goal: 0.25, effort: -0.05 },
        audit: { hash, distance: 0.9, second: true, adjusted: true },
      }] }],
  };
  const result = examineReplay({ data, sha256: digest(data) });
  expect(result[0].classification).toBe('INVALID_FIXTURE');
  expect(result[1].progressDuringRecall).toBeCloseTo(0.1);
  expect(result[1].classification).toBe('TIMEOUT_NO_PROGRESS');
  expect(() => examineReplay({ data, sha256: hash })).toThrow('Replay checksum');
  data.records[1].trace[0].reward += 1;
  expect(() => examineReplay({ data, sha256: digest(data) })).toThrow('Reward reconciliation');
});
