# Phase 02 · Single-agent sensory sandbox

Run `npm ci` and `npm run headless`. The latter loads TypeScript through Vite
in middleware mode without starting a web server. It runs seeds 0–9 to the end
of each episode and prints aggregate counts and the last sensory frame.
The independent Three.js glade remains available through `npm run dev`.

## Ownership and tick order

1. **S** lives in src/simulation/world.ts. A uint32 seed drives an LCG and a
   jittered 6 by 6 layout of circular rocks, plants and water on flat ground
   bounded at ±16 metres. Plants have private nutrition and toxicity values.
2. **O** comes from src/simulation/sensors.ts. SensoryManager projects frozen
   features at reset and after every action. Calling observe again is pure.
3. **H** belongs to one NPCBrain in src/agent/brain.ts. ObservationProcessor
   updates a belief summary of contacts, visible count and energy change.
   WorkingMemory holds 16 recent frames for at most 40 ticks. EpisodicMemory
   keeps the last 32 actual obstructions or successful interactions. Capacities
   and retention are constructor settings. Both rings serialize in time order.
   Reset replaces the brain. No brain receives another agent's memory.
4. **A** is either a caller's action or the baseline proposal. ActionSelector
   turns right after obstruction, otherwise moves with occasional left turns.
   This is a deterministic reflex without learned weights or resource knowledge.
5. The environment checks the discrete vocabulary and shared safety gate,
   applies motion, records contacts, evolves physiology and increments the tick.
   After fresh perception and memory updates, **R** is the change in health.
   The supervisor gets an Experience. The brain receives only the sensory DTO.

The supervisor owns Environment, checkpoints, audit and memory diagnostics.
Only src/agent/protocol.ts types cross the proposed worker boundary.
No worker, external code sandbox or model training runs here. An import
allowlist and type checks guard repository code, not arbitrary hostile plugins.

## Observation and action spaces

NPCObservation v1 in src/agent/protocol.ts is independent of the old Phase 01
sample DTO. Tick is the frame time in 50 ms units. sampledAt identifies the
last vision and hearing sample. Set period to 1–100 ticks. Contacts, body and
physiology always refresh. Set noise to 0–1 radians of deterministic bearing
perturbation, keyed only by tick and perceived direction.

| Channel | Projection and defaults |
| --- | --- |
| VisionSensor | Up to 12 largest features, 9 m sight and 0.65π radian FOV. Relative bearing, angular diameter, hue and distance bands below 2 m, 2 to under 5 m, and 5 m or more. A centre ray to the near surface tests opaque circles. |
| HearingSensor | Eight strongest signals within 12 m. Source level divided by 1 + squared distance, multiplied by 0.35 through obstacles. Bearing rounded to 15° sectors and intensity rounded up to 1/64 steps. Water emits sound. |
| TouchSensor | Ground plus actual obstruction or successful reach events. |
| ProprioceptionSensor | Orientation in radians, speed in m/s, signed direction and balance. |
| InternalStateSensor | Normalized hunger, thirst, fatigue, energy and health. Temperature in °C. Rates, effort, recovery, damage and ambient temperature are configurable per environment. |

No object IDs, semantic names, global coordinates, seed, plant properties,
debug reasons or maps are projected. Future image sensors need a new schema.
Range uses centre distance. Water does not occlude. Centre rays approximate
visibility and cannot represent a partially visible silhouette.

## Episode API

```ts
import { Environment } from './src/simulation/environment';

const env = new Environment(42, { period: 2, horizon: 500 });
const first = env.observe();
const transition = env.step(env.propose());
const saved = env.serializeState();
env.reset(7);
env.restoreState(saved);
```

Move and retreat attempt 0.1 m per step. Left and right rotate 45°.
Stop and observe hold position. Rest recovers energy. Interact attempts
contact within 0.5 m of a surface. Warn emits a one-tick event with no
other listener in this version. All attempts cost one tick. Illegal requests
throw without stepping. The last 64 outcomes are for supervisor audit only.
There is no executable consumption, hunting or attack action.

Experience v1 contains observation, action, reward, nextObservation,
terminated and truncated. getReward returns the last reward, initially zero.
isTerminated means zero health. isTruncated means a live agent reached
the horizon (default 2,000 ticks, maximum 10,000). Reset before stepping again.

Snapshot v1 stores seed, content version, tick, options and accepted actions.
Restore replays into a candidate and compares canonical JSON including an
FNV-1a checksum over the payload and reconstructed world before swapping.
Keep the exact string. Time is linear in episode length. Rejected attempts
are outside replay. Checksums detect corruption and provide no authentication.
Replay is tested on the same runtime. Floating-point parity between engines
and migration from future content versions remain unverified.

## Verification and limits

Local Linux, Node 24.22.3. Typecheck and production build passed. Vitest passed
31 tests in four files. The demo completed 10,762 steps and 231 blocked moves
across ten episodes at about 106,290 steps/s in one run excluding loader startup.
This is a CPU smoke measurement. Device performance and learning quality
require separate benchmarks. Chromium 156 with SwiftShader passed desktop,
emulated touch and WebGL-disabled checks against the Pages-path production build.

The sandbox has one agent, static resources, simple physiology and no feeding,
drinking, wildlife or social exchange. Phase 03 should add shielded resource
interactions, disjoint training/validation/test seeds and held-out comparisons
against this reflex before considering any candidate promotion.
