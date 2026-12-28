import { readFileSync } from 'node:fs';
import { examineReplay } from './o3-replay-analysis.mjs';

const replay = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const metrics = examineReplay(replay);
const rows = replay.data.records.map((record, index) => {
  const result = metrics[index];
  if (!record.trace) return result;
  const start = record.trace.findIndex(row => row.audit.adjusted);
  const late = start < 0 ? [] : record.trace.slice(start + 1);
  const reacquired = late.find((row, i) => row.observation.cue.status === 'VISIBLE_GOAL' &&
    (late[i - 1] ?? record.trace[start]).observation.cue.status !== 'VISIBLE_GOAL');
  const best = late.reduce((closest, row) => row.audit.distance < closest.audit.distance ? row : closest,
    start < 0 ? record.trace[0] : record.trace[start]);
  return { ...result, secondEncounter: record.trace.find(row => row.audit.second)?.tick,
    afterTurn: record.trace[start]?.tick, reacquired: reacquired?.tick, closestAfterTurn: start < 0 ? null : best.audit.distance,
    departure: start < 0 ? null : result.final - best.audit.distance, closestTick: start < 0 ? null : best.tick,
    lateVisible: late.filter(row => row.observation.cue.status === 'VISIBLE_GOAL').length,
    lateRemembered: late.filter(row => row.observation.cue.status === 'REMEMBERED_GOAL').length,
    lateStop: late.filter(row => row.decision.action === 'STOP').length,
    lastAction: record.trace.at(-1).decision.action };
});
console.log(JSON.stringify(rows, null, 2));
