# Social learning and communication

## Sensory boundary

SocialFrame extends Phase 02 NPCObservation with socialVersion 1, visible
neighbor silhouettes and a time-stamped witness sample. The witness stores
up to 12 visible humanoid gestures with relative bearings, apparent sizes
and headings, the same observer's visible scenery at gesture onset, and
up to eight audible pulses. Actor and scenery projections use the same
field of view, centre-ray occlusion, range and configured bearing jitter.
Bodies also occlude scenery. No name, global position, policy, private reward,
memory, health or inferred intention is transmitted.

A gesture represents a visible attempt. It can fail. The simulator treats
the performed motion category as perceptible, without computer vision.
Waiting and yielding look alike. Calls look alike visually. A learner
ignores duplicate or stale samples. Infrequent sampling may miss events.

## S1 learner

The goal is to bias exploration from public demonstrations and then adapt
using personal reward. A separate sparse table per learner is small enough
for CPU rollouts. The state is a four-bin hue, three-bin bearing and binary
angular-size cue for the largest shape, or a scan state. At most 25 rows
hold nine motor and resource action values each. S1 intentionally compresses
the richer observations. It does not encode hunger, thirst or a map.

SocialObservationProcessor uses a visible actor and visible shapes to
estimate an actor-relative cue. It converts apparent size to relative range
using the toy body's 0.25 m and scenery's 0.45 m radius assumptions, subtracts
vectors in the observer frame, and rotates by the observed heading. It keeps
the nearest candidate in a plausible forward cone. The observer never asks
the teacher what it saw. Occlusion, noise, different shape sizes or several
nearby objects can make this approximation wrong.

ObservedActionBuffer retains 64 recent pairs. ObservationalLearner moves
the estimated state-action entry 16% toward 0.65 for each accepted pair.
This imitation prior does not require the teacher's outcome or Q values.
Personal experience uses Q-learning with rate 0.18 and discount 0.94.
Terminal transitions omit bootstrapping. All students start empty. Only
their own parameters persist across practice episodes. See the
[controlled study](SOCIAL_EVALUATION.md).

The Phase 03 reward uses only the individual's own sensed changes. It adds
8 times hunger and thirst reduction and 3 times health change, then subtracts
0.035 per decision, 0.12 for obstruction and 0.06 times energy spent.
There is no bonus for watching, following, signaling, proximity or sharing.

## Communication

Warning, attention, presence, request and response are actuator names.
They emit one-decision tones at 300, 410, 520, 630 and 740 Hz with nominal
level 0.9. HearingSensor applies range, inverse-distance-squared attenuation
with a unit offset, obstruction, directional jitter and quantization.
Listeners receive only tone, relative bearing and intensity. A pulse has no
assigned interpretation.

The optional exchange profile learns whether to use its motor policy, yield
or call. Its private seven-action table sees neighbor presence, strongest
tone and a large-shape flag. It explores at 25%, uses rate 0.15 and discount
0.94, and updates from individual reward. No shared vocabulary or cooperative
strategy has been established.
