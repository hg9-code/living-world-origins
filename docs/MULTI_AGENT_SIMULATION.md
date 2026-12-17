# Phase 04 shared simulation

![Ecosystem spectator with four humanoids and four herbivores](social-results/ecosystem.jpg)

Run `npm run dev` on localhost after `npm ci`. Choose **Hệ sinh thái** or
add `?ecosystem` to the site root. Select a numbered NPC, use **Theo dõi**
to follow it, pause or restart. The lower panel shows its action, hunger,
thirst, health and energy and compares all four actions by marker color.
The demo replays seed 460000000 with run-zero S1 observer and independent
tables, Phase 03 Q1 and a visual reflex. These controllers are frozen.
Two hares and two deer act in the same habitat. Browser playback is slowed
to roughly 360 ms per 250 ms of simulated time. Training runs headlessly.

## API and ownership

```ts
import { MultiAgentEnvironment } from './src/social/environment';

const env = new MultiAgentEnvironment(7, {
  humans: 2, animals: 2, period: 5, noise: 0.02,
  profiles: [{ policy: 'individual' }, { policy: 'social', exchange: true }],
});
const ids = env.getActiveAgents();
const frame = env.observe('a0');
env.step({ a0: 'yield' });
const reward = env.getAgentReward('a0');
const status = env.getAgentStatus('a0');
const saved = env.serializeState();
env.reset(8);
env.restoreState(saved);
```

The field accepts up to 16 total bodies with at least one humanoid. The
default is four externally controlled humans. Unspecified external actions
wait. Q1 is an external controller reference. Individual and social profiles
can propose and update their own policies. External supervisors can supply
any subset of simultaneous actions. Each body has its own physiological
state, 16-frame working memory, 32 contact episodes, 64 recent transitions,
64 inferred demonstrations, personal parameters and exploration stream.
Profiles can vary hearing, sight and effort. Reset recreates all of them.
No leader or occupation is assigned.

The controller receives only its own frozen SocialFrame. The supervisor owns
getAgentStatus, view, metrics, inspect and replay. Diagnostic copies never
enter the learner. DecisionBatch v1 and serializable frames provide a future
worker boundary. No workers or network transport run here.

## Resolution contract

1. Obtain every proposal from the previous frame. Reject a batch containing
   an unknown agent or unsupported action before physics, observation or
   nutrition changes. Count unsafe proposals.
2. Sample visible gestures and calls at the starting geometry. Honor the
   refresh period in 20 Hz ticks, sampled at decision boundaries.
3. Identify the first available patch within 0.6 m of its edge for each
   participant. Check material, entity class and intent before consumption.
   Resolve contention in spawn order rotated by round modulo living count.
4. Advance five fixed 50 ms ticks. Turns are impulses. Movement checks rocks,
   live plants and body circles in that same priority order. A body can
   exit a plant that regrew around it. Stop advancing a body at zero health.
5. Regenerate resources, project individual frames, compute personal reward,
   record transitions and update enabled learners. The episode stops when
   nobody remains active or the horizon expires (400 rounds by default,
   maximum 2,000). Individual survival time uses the last body's own tick.

The snapshot is canonical local JSON with version, seed, options, accepted
batches, rejection count and an FNV-style corruption checksum. Restore
checks size and structure and replays into a candidate before replacing
state. It reconstructs internal memories and tables. A supervisor must
retain its own external controller state or provide the same subsequent
actions. Cost grows with history. Same-runtime replay is tested. No
cross-engine bitwise guarantee or hostile checkpoint authentication is made.
