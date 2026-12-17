# Phase 04 social learning evaluation

**Visible Q1 demonstrations improved acquisition of a short resource-use
task under these conditions.** The effect was smaller when the resource
could start behind the learner. The study does not demonstrate a shared
language, intentional cooperation or general social intelligence.

![Trial success across 12 learners per condition](social-results/comparison.png)

## Reproduction and controls

After `npm ci`, run `npm run train:social` then `npm run eval:social`.
The first command writes runs/social/students.json with student tables,
training outcomes, design and hashes. The second checks the teacher and
student digests before writing evaluation.json, field.json, exchange.json
and profile.json. Commands replace these local research outputs. They do
not install a policy into a running NPC. The [saved reports](social-results/)
include the design, training records, seeds and raw evaluation rows.

Five conditions had 12 independent learners each. Every learner started
with an empty personal table. A received no demonstrations. B observed
the frozen Phase 03 Q1 model from seed 713 at episode 7,500. C observed
uniform random actions. D had the same Q1 demonstrator behind a physical
rock screen. E observed Q1 with full-circle placements during lessons.
Each observer had 12 ten-decision lessons, then all conditions had 12
matched solo Q-learning practice episodes. The student saw its own witness
frames only. Each practice and test episode reset bodily state and memory.
The only carried model was the student's own table.

Lesson seeds were 410000000 + 100 × run + lesson. Practice seeds used the
same offsets from 420000000. Two disjoint test panels each used 60 layouts,
starting at 430000000 and 440000000. Each layout held one plant or pool
1.1–2.9 m away. Even seeds had water and odd seeds food. The first panel
sampled bearings within ±0.775 radians. The second used the full circle.
Every learner was evaluated alone with frozen parameters and 5% exploration
after 30% exploration in practice. Success required sensed recovery within
24 decisions. A timeout is a failed trial, not necessarily death.

## Solo results

Means and population SD across 12 learners are percentages. Each condition
ran 720 trials per panel. The 7,200 trials reuse the same 120 layouts for
paired comparisons. They are not 7,200 independent environmental samples.

| Condition | Forward success | Full circle success | Visible frames / learner | Accepted examples / learner | First six practice wins |
| --- | ---: | ---: | ---: | ---: | ---: |
| A · Independent | 4.2 ± 6.0 | 4.3 ± 6.7 | 0 | 0 | 9.7% |
| B · Visible Q1 | 91.7 ± 18.6 | 61.4 ± 28.2 | 120 | 58.4 | 94.4% |
| C · Random actor | 5.1 ± 7.8 | 6.0 ± 6.4 | 120 | 77.9 | 12.5% |
| D · Blocked Q1 | 4.2 ± 6.0 | 4.3 ± 6.7 | 0 | 0 | 9.7% |
| E · Full-circle lessons | 77.5 ± 25.4 | 52.8 ± 30.7 | 112 | 40.3 | 79.2% |

B improved over A by 87.5 percentage points forward and 57.1 points on
full-circle transfer. C supplied more candidate examples than B but showed
little improvement. The occluded condition matched independent learning.
This tests the contribution of visible gestures, not shared initialization.

B reached both food and water in 91.7% of their respective forward trials,
averaging 5.10 and 4.87 decisions conditional on success. Full-circle rates
were 62.2% food and 60.6% water, averaging 7.06 and 6.13 decisions. Step
means give equal weight to learners with at least one success. The raw report
includes denominators, rewards, early/late practice scores and variability.

## Shared-field check

Each of 12 new fields (450001000–450001011) hosted one frozen learner from
each condition and three scripted herbivores simultaneously. Starting slots
rotated. Time alive is capped at 40 simulated seconds. Resource columns count
individuals who actually used a resource at least once.

| Group | Seconds alive ± SD | Food / 12 | Water / 12 | Alive at cap / 12 |
| --- | ---: | ---: | ---: | ---: |
| Independent | 10.31 ± 0.27 | 0 | 0 | 0 |
| Visible Q1 | 22.94 ± 13.57 | 8 | 7 | 3 |
| Random actor | 10.52 ± 0.77 | 1 | 0 | 0 |
| Blocked Q1 | 10.33 ± 0.23 | 0 | 0 | 0 |
| Full-circle lessons | 17.70 ± 10.74 | 8 | 7 | 1 |

The fields recorded 242 plant portions including 123 taken by animals,
172 drinks, three contested events and four simultaneous shared uses.
Counts include wildlife. Frozen S1 has no signaling or yielding actions.
Field results are descriptive because actors affect one another, starting
slots differ and the sample is small.

A separate test enabled online exchange choices for four learners and two
herbivores in each of 12 habitats (450002000–450002011), up to 120 rounds.
There were 1,100 emissions and 3,197 receiver detections. No yield coincided
with another participant using that patch. Exploratory calls alone are not
evidence of meaningful communication. All studies recorded zero violations.
Adversarial unit tests separately check forbidden proposals.

## Performance, reproducibility and limits

Linux cloud CPU, Node 24.22.3. Training 60 students took 459 ms and 337 ms
in two runs after loading the teacher. Student artifacts and solo, field and
exchange reports matched byte for byte. A profile starting with four Q1
humanoids and four herbivores completed 200 rounds in 18.6 ms on the first
run. The replay string used 9,115 bytes. Node reported 52.6 MB heap used
after the study, including Vite and all report data. This is neither peak
memory nor the isolated cost of the environment. Living counts can decline
during profiling. Physical phone performance remains unmeasured.

Training exposure differs between independent and observing learners.
The benchmark assumes identifiable gestures, calibrated silhouette sizes,
stable colors and short single-need trials. Passive demonstrations do not
establish peer teaching intent. Future studies should match total experience
budgets, vary visual cues and sensor noise, increase the practice budget
for independent learners, and test whether signal ablation changes outcomes.
