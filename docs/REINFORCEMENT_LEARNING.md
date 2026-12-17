# Sensory Q-learning

The task is short-horizon recovery in a small partially observable environment.
A sparse table fits this discrete experiment. A neural approximator would add
optimizer state, model dependencies and mobile cost before we have evidence
that the extra capacity helps. State aliasing limits what this table can learn.

## What the learner sees

RLPolicy in src/rl/policy.ts accepts only Phase 02 NPCObservation v1. The
private Encoder combines two need flags (thirst and hunger above 0.55), a
blocked-contact bit and the second visible shape's direction if present.
For the largest visible shape it uses a four-bin hue, relative bearing
(left/centre/right with boundaries ±0.4 radians) and angular size above or
equal to 0.9 radians. In an empty view it uses the preceding frame's largest
shape direction and current loudest sound direction, each with a missing bin.
That one-frame trace is private, resets every episode and is absent from
the shared checkpoint. The longer Phase 02 memory rings remain available
to the original brain. Q1 does not perform map building or episodic recall.

There are at most 4 × (24 + 16) × 2 × 4 = 1,280 rows with nine actions.
The order is move, left, right, stop, rest, interact, drink, consume, retreat.
Rows start at zero. Ties are sampled uniformly. No action preference, object
class, resource direction, location, seed or nutrition field enters the table.
Colors remain stable across layouts, so the benchmark cannot establish
transfer to new appearances. Random streams are initialized by the supervisor.

## Environment and reward

Survival in src/simulation/survival.ts reuses Phase 02 world primitives,
20 Hz advancement, physiological dynamics and occluded sensing. Each decision
advances five ticks unless health reaches zero. Turns are 45° impulses.
The observation updates after the decision. EpisodeManager constructs a
fresh environment per rollout. The original Phase 02 replay API remains separate.

Each task starts with the relevant deficits at 0.72 and others at 0.10.
Water and food begin 1.3–3.1 m away at seeded angles. Obstacle tasks place
rocks with variable positions. Each resource has one use. A use attempt
checks the first object within 0.6 m of its surface. A valid drink lowers
thirst by up to 0.75. A plant lowers hunger by up to 0.66–0.76. The plant's
actual value stays in the simulator. All plants in this experiment have zero
toxicity. There is no collection or storage. A failed reach spends the
decision without transferring resources. No automatic navigation occurs.

The shared safety gate requires water and an inanimate target for drinking,
plant material and flora for eating, and denies harmful intent. Unsupported
proposals are audited and rejected before time advances. Misses, including
an unsuitable object, are tracked separately. The supervisor's audit and
rendering view are excluded from observations and transitions.

Hunger and thirst rise at 0.035/s. The default experiment uses 0.5 health
damage per second under stress. Energy, fatigue and temperature retain the
Phase 02 effort and rest rules. Zero health terminates in failure. Both
deficits at or below 0.55 terminate in success. The 48-decision limit truncates
a live unfinished episode. Default deficits usually cause failure before it.

RewardCalculator accepts configurable weights. Its default sum is

    8 × (decrease in thirst + decrease in hunger)
    + 3 × change in health
    − 0.035 per decision
    − 0.12 for blocked movement
    − 0.06 × positive energy expenditure

All terms use successive sensory frames. Waiting costs time, repeated use of
depleted objects cannot earn recovery, and hidden labels earn no bonus.
There is no reward for seeing a particular object or moving toward a known point.

## Update and ownership

RLTrainer applies online one-step off-policy Q-learning after recording each
transition. The target is reward plus 0.94 times the best next Q value.
True terminal transitions omit the bootstrap. Time limits retain it. Update
the chosen entry by the learning rate times the target error. The rate falls
linearly from 0.10 toward 0.015. Exploration falls from 0.55 to a floor of
0.08. Evaluation uses a fixed 0.05 exploration probability to reduce repeated
loops. No optimization runs during evaluation or rendering.

ExperienceBuffer stores the last 256 transitions by default, up to 65,536.
The collector records version, episode, tick, policy version, sensory frames,
action, reward components, outcome and both ending flags. Q1 updates online
without sampling old transitions. ExperienceBatch v1 and PersonalAdaptation
are interfaces only. No transport, adaptation, shared memories or aggregation
runs. See [training](TRAINING_PIPELINE.md) and [results](RL_EVALUATION.md).
