export function recoveryController(api, { arm, table, training, rng, epsilon, alpha, gamma }) {
  const shaped = arm === 'recovery-only' || arm === 'recovery-hierarchy';
  const hierarchical = arm === 'hierarchy-only' || arm === 'recovery-hierarchy';
  const progress = api.recoveryMemory();
  const phases = {}, skillCounts = {}, durations = {};
  let rewardedArrival = false;
  let active, motor, motorUpdates = 0, skillUpdates = 0, rejectedSkills = 0, selectionMs = 0;
  const values = (namespace, width) => {
    const key = arm + '|' + namespace;
    return table[key] ?? (training ? (table[key] = new Array(width).fill(0)) : new Array(width).fill(0));
  };
  const best = (choices, scores) => choices.reduce((a, b) => scores[b] > scores[a] ? b : a);
  const choose = (choices, scores) => training && rng() < epsilon ?
    choices[Math.floor(rng() * choices.length)] : best(choices, scores);
  function finishOption(bootstrap) {
    if (!active) return;
    const { elapsed, cumulative, factor, failed } = active.option.result();
    const key = active.option.skill + ':' + elapsed;
    durations[key] = (durations[key] ?? 0) + 1;
    rejectedSkills += Number(failed);
    if (training) {
      const delta = alpha * (cumulative + factor * bootstrap - active.row[active.index]);
      if (delta) skillUpdates++;
      active.row[active.index] += delta;
    }
    active = undefined;
  }
  function updateMotor(bootstrap) {
    if (training && motor) {
      const delta = alpha * (motor.reward + gamma * bootstrap - motor.prior - motor.row[motor.action]);
      if (delta) motorUpdates++;
      motor.row[motor.action] += delta;
    }
  }
  return {
    pick(observation, baseline) {
      const phase = progress.state(observation);
      phases[phase] = (phases[phase] ?? 0) + 1;
      const key = api.recoveryKey(observation) + (shaped ? '/' + phase : '');
      if (hierarchical) {
        const start = performance.now();
        const allowed = api.availableSkills(observation).map(skill => api.navigationSkills.indexOf(skill));
        const row = values('skill|' + key, api.navigationSkills.length);
        if (active?.option.done(observation)) finishOption(row[best(allowed, row)]);
        if (!active) {
          const index = choose(allowed, row);
          const skill = api.navigationSkills[index];
          active = { index, row, option: api.activeOption(skill) };
          skillCounts[skill] = (skillCounts[skill] ?? 0) + 1;
        }
        selectionMs += performance.now() - start;
      }
      const skill = active?.option.skill;
      const row = values('motor|' + (skill ?? 'flat') + '|' + key, baseline.length);
      const allowed = skill ? api.skillMotors(skill) : baseline.map((_, i) => i);
      const scores = row.map((value, i) => value + baseline[i]);
      updateMotor(scores[best(allowed, scores)]);
      const action = choose(allowed, row.map((value, i) => value + baseline[i]));
      motor = { row, prior: baseline[action], action, reward: 0 };
      return action;
    },
    record(observation, result, original, originalParts) {
      const motion = { ...result.diagnostic, blocked: result.blocked };
      const parts = shaped ? api.recoveryReward(observation, motion, motor.action) : {};
      if (rewardedArrival && parts.arrival) parts.arrival = 0;
      rewardedArrival ||= Boolean(parts.arrival);
      const reward = original + Object.values(parts).reduce((sum, value) => sum + value, 0);
      motor.reward = reward;
      progress.record(motion);
      active?.option.record(reward, result.blocked, gamma);
      return { reward, parts: { ...originalParts, ...Object.fromEntries(Object.entries(parts).map(([k, v]) => ['local_' + k, v])) } };
    },
    finish() { updateMotor(0); finishOption(0); },
    metrics: () => ({ phases, skillCounts, durations, motorUpdates, skillUpdates, rejectedSkills, selectionMs }),
  };
}
