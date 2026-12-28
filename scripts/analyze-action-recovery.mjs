import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const archived = read('docs/performance/h1r10/hmm-ddqn-policy.json').data;
const vite = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, watch: null, ws: false } });
const { actionValues, argmax, createDQN, doubleTarget, networkDiagnostics } = await vite.ssrLoadModule('/src/training/double-dqn.ts');
const { random } = await vite.ssrLoadModule('/src/rl/policy.ts');
await vite.close();
const mean = values => values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null;
const counts = values => [0, 1, 2, 3, 4].map(action => values.filter(value => value === action).length);
const historical = Object.fromEntries(['ddqn-local', 'hmm-ddqn'].map(arm => {
  const { network } = archived.models[arm];
  const { entries } = network.replay;
  const initial = createDQN(network.input, network.width, network.replay.capacity, random(997));
  const online = entries.map(row => networkDiagnostics(network, row.x));
  const neutral = entries.map(row => actionValues(network, row.x.map((value, i) => i >= 21 ? 0 : value)));
  const randomizedBelief = entries.map((row, i) =>
    actionValues(network, [...row.x.slice(0, 21), ...entries[(i + 1) % entries.length].x.slice(21)]));
  const first = archived.training.find(row => row.arm === arm);
  return [arm, {
    firstEpisode: first.proposed, allTraining: counts(archived.training.filter(row => row.arm === arm)
      .flatMap(row => row.belief.trace.map(tick => tick.action))),
    replay: counts(entries.map(row => row.action)),
    meanRewardByAction: [0, 1, 2, 3, 4].map(action => mean(entries.filter(row => row.action === action).map(row => row.reward))),
    terminal: entries.filter(row => row.done).length,
    visible: entries.filter(row => row.x[0]).length,
    remembered: entries.filter(row => row.x[1]).length,
    moved: entries.filter(row => row.next[15] > 0).length,
    blocked: entries.filter(row => row.next[14]).length,
    meanBeliefEntropy: mean(entries.map(row => row.x[25])),
    beliefEntropyRange: [Math.min(...entries.map(row => row.x[25])), Math.max(...entries.map(row => row.x[25]))],
    initialGreedy: counts(entries.map(row => argmax(actionValues(initial, row.x)))),
    finalGreedy: counts(online.map(row => argmax(row.values))),
    beliefZeroGreedy: counts(neutral.map(argmax)),
    beliefSwappedGreedy: counts(randomizedBelief.map(argmax)),
    meanAbsQShiftAfterBeliefSwap: mean(randomizedBelief.flatMap((values, i) => values.map((q, action) => Math.abs(q - online[i].values[action])))),
    beliefSwapsChangingGreedy: randomizedBelief.filter((values, i) => argmax(values) !== argmax(online[i].values)).length,
    onlineNorm: Math.hypot(...network.online), targetNorm: Math.hypot(...network.target),
    meanActive: mean(online.map(row => row.active)), peakActivation: Math.max(...online.map(row => row.peakActivation)),
    peakQ: Math.max(...online.flatMap(row => row.values.map(Math.abs))),
    targetAge: network.steps % 64,
    meanAbsTD: mean(entries.map((row, i) => Math.abs(online[i].values[row.action] -
      doubleTarget(row.reward, row.done, 0.94, actionValues(network, row.next),
        networkDiagnostics(network, row.next).target)))),
  }];
}));
console.log(JSON.stringify(historical, null, 2));
