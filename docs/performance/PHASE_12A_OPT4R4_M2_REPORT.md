# Phase 12A.1R.2-OPT.4R.4-M2: Maritime Vehicles, Passengers, Animals and Cargo

**Status: implemented and tested headless (deterministic, real engine and real host process); rendered in Chromium with SwiftShader. PHYSICAL GPU: NOT TESTED.**

- No vehicle RL, no OPT.5 and no Phase 12A.2 work. The Phase 12A.1R.2 gate stays open.
- Voyages, boarding and loading are **host commands** (operator / scenario), validated by the authority. NPC policies do not yet propose them and receive no map or route.
- Every older world is unchanged: natural6 is a new preset, and natural5 and older worlds never run the transport step (byte fixtures pass unregenerated).

Headless numbers: seed 73, Node 24.24.0, one thread on this development machine, wall clock. Raw data is in [`opt4r4m2/data/`](opt4r4m2/data/); screenshots are in [`opt4r4m2/visual/`](opt4r4m2/visual/).

## Summary

| Part | Result |
|---|---|
| A. Catalog | `vessels-1` (RAFT, BOAT, SAILBOAT) and `cargo-1` (8 categories, 17 plant-only or material item types), frozen; the brief's limits verbatim |
| B. Capacity | seats, pens (by animal size), cargo mass, total payload and heel are checked **before** every load; overload refused with the reason, nothing dropped |
| C. Cargo | stable `Item-n` ids, quantity, unit mass, owner; per-type totals conserved on every seal; shore stores for unloading |
| D. Physics | deterministic 4-substep hull model: buoyancy/draft from payload, drag, thrust, current, wind, lateral damping, 11-point hull/shore check, impact damage; no teleport (fenced) |
| E. Range | energy in metres at the reference load, consumption grows with payload and environment; exhausted → propulsion stops, the hull drifts, event logged |
| F. Voyages | sailboat A → B → C → A across the ocean (3/3 arrivals, berth error 0.74–0.78 m), boat on the coast with a hare, raft on a river (R 512); ocean refused for raft and boat |
| G. Authority | vessels, passengers, animals and cargo move between regions atomically with the hull; fenced commands (owner, epoch); 8 region crossings in the sailboat run |
| H. Checkpoints | natural6 checkpoints with vessels mid-voyage; restore + continue in-process and in the real host after SIGKILL; tampering refused; natural5 ⇄ natural6 migration |
| I. Performance | see the tables below: no regression for worlds without vessels; voyage planning is 2.3–3.1 s synchronous (open item) |
| J. Visual evidence | 13 views from authoritative checkpoints, real GLBs |

## Baseline (before any change)

Branch `feature/phase-12a1r2-opt4r4-m2` from `feature/phase-12a1r2-opt4r4-m1` (9b12128), Node 24.24.0.

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | **FAIL 1 / 270**: the known `tests/embodiment.test.ts` "hierarchical detail releases its geometry when leaving the surface" 5000 ms timeout under load (same as the M1 baseline) |
| `npm run build` | PASS |
| `npm run test:host-cli` | PASS |
| `npm run assets:validate` | PASS (25 assets, 75 files, 7 115 292 bytes) |
| `npm run test:host` | PASS |
| `npm run test:ecology-host` | PASS |

## A. Catalog (`src/transport/catalog.ts`)

The brief's values are used unchanged. The physical parameters they need (hull length, beam, empty mass, waterplane, draft, turn rate, crew, current limit, boarding reach) are design values chosen to be plausible for the hull sizes.

| | RAFT | BOAT | SAILBOAT |
|---|---|---|---|
| NPC seats | 2 | 4 | 8 |
| Animal pens (sizes) | 1 (small) | 2 (small, medium) | 4 (small, medium, large) |
| Payload / cargo | 250 / 80 kg | 800 / 300 kg | 2 500 / 1 200 kg |
| Top speed | 1.5 m/s | 3 m/s | 6 m/s |
| Range (reference load) | 100 m | 1 000 m | 10 000 m |
| Min. depth (plus 0.1 m clearance and payload draft) | 0.3 m | 0.8 m | 1.5 m |
| Waters | river, lake | river, lake, coast | coast, ocean |
| Hull L × B, empty mass, empty draft | 3 × 1.6 m, 120 kg, 0.10 m | 5 × 1.8 m, 220 kg, 0.25 m | 9 × 2.8 m, 1 800 kg, 0.70 m |
| Propulsion, crew | pole, 1 | oars, 1 | sail, 1 |
| Durability | 60 | 150 | 400 |

**Planet scale.**

- At R 128 the circumference is 804 m. A sailboat's 10 km range is about 12 laps, so range never limits a voyage there.
- The A → B leg is 430 m planned.
- Rivers at R 128 are too narrow and shallow for any raft berth. At R 512 there are 1 585 raft-navigable river nodes, so the raft scenario runs at R 512.
- Range never moves a hull: it is spent along the simulated path.

**Animals.** Hare (small, 3.5 kg), ibex (medium, 55 kg), deer (large, 48 kg).

**Cargo** (`cargo-1`). TOOLS, OBJECTS, WOOD, STONE, RAW_MATERIALS, HARVESTED_PRODUCTS, FOOD, AGRICULTURAL_PRODUCTS. Every item type has a unit mass and a display GLB (crate, sack, basket, log, stone and so on). No food is animal-derived (the plant-only diet rule).

## B. Capacity (`capacity`, `src/transport/vessels.ts`)

Every `board`, `load` and `provision` command checks the whole vessel before it changes anything:

- a free seat or a free pen of the animal's size;
- cargo mass ≤ the cargo limit;
- total payload (70 kg per NPC + animal mass + cargo) ≤ the payload limit;
- heel moment ≤ the hull's limit.

A refused command returns the reason and changes nothing. Validation on every seal refuses a world with duplicate seats, a passenger in two places, more than the limits, or lost or duplicated items.

Capacity scenario (BOAT at C, `m2-evidence` view v06/v07):

| Command | Result |
|---|---|
| load 13 logs (286 kg) | ok |
| load 1 more log | **refused**: "cargo 308 kg exceeds 300 kg" |
| load 2 grain (296 kg) | ok |
| load 1 more log | **refused**: "cargo 318 kg exceeds 300 kg" |

## C. Cargo and stores

Cargo entries carry `id` (`Item-n`, never reused), `type`, `category`, `qty`, `unitKg`, `kg`, `owner` and a cargo slot. `unload` moves units to a shore store at the landing point, or splits an entry. Per-type totals (`TransportRecord.totals`) must equal the units aboard plus the units in stores on every seal, so no unit is created or lost. Animals keep their wildlife id and record (species, sex, age, state). While aboard they are held out of the wildlife step and released at the landing.

## D. Physics (`stepTransport`)

Each tick runs 4 deterministic substeps:

- Draft follows the displaced mass (hull + payload over the waterplane area).
- Depth under every one of 11 hull outline points must exceed the loaded draft plus clearance.
- Thrust (pole, oars or sail with the steady wind), quadratic drag, lateral damping, and the water current from `relief-3` act on the hull.
- Wind drift applies only when unpropelled.

A move that would put any outline point on land or in shallows is **refused**: the hull stays where it was, stops, and takes impact damage above 0.3 m/s.

- The helm (pure pursuit, turn in place, astern escape) never moves the hull itself.
- `fenceVessels` refuses any tick that moves a hull more than (top speed + strongest current) × dt.

In the sailboat run, 26 moves were refused against a shoal (no impact damage; durability 400 / 400). The largest step in each run was below its type's limit:

| | Largest step | Fence limit |
|---|---|---|
| SAILBOAT | 4.89 m | 7 m |
| BOAT | 1.69 m | 4.8 m |
| RAFT | 0.83 m | 2.7 m |

## E. Range

- Energy is in metres at the reference load.
- Consumption grows with payload and is higher against river current.
- A voyage is refused if its route needs more than the energy left (+10 %).
- Exhaustion: in the raft test the energy is set to 0.5 m mid-river. Propulsion stops at the next tick, status becomes `exhausted`, an `exhausted` event is logged, and the raft drifts with the current. Everyone stays aboard, and every step is within the fence.
- A moored hull with crew aboard regains `regen` per tick at a shore.

## F. Voyages

Planning (`waterRoute`) is an A* over a 1 m-class water grid restricted to the type's waters and depth at its payload draft. Every hull pose on the route is checked. The approach to a berth is surveyed (`berthLeg`): an approach point 1.5 L astern with room to turn, and a straight final leg on which the oriented hull floats. A berth also needs a safe landing (`landingFrom`).

Arrival requires the hull near the berth **and** a safe landing; otherwise the helm keeps working. After 40 consecutive refused ticks the voyage is aborted where the hull lies (logged, nothing moved).

| Scenario | Radius | Result |
|---|---|---|
| SAILBOAT A → B → C → A | 128 | 3 / 3 arrivals; legs 449 / 238 / 166 ticks; planned 430 / 294 / 213 m; berth error 0.74 / 0.77 / 0.78 m; 8 region crossings; Kin-A2 disembarks at B and 2 logs are unloaded there |
| BOAT, coastal with a hare | 128 | Kin-B1 walks 82 m and boards; Hare-10 walks into pen 1; **ocean voyage refused** ("no river/lake/coast route at 0.80 m draft"); coastal voyage arrives; both land |
| RAFT, river | 512 | 2 founders board; **sea refused** ("destination water coast not allowed for RAFT"); river voyage arrives; both land |

## G. Authority

A vessel lives in the region that contains its hull, together with its passengers (held actors), animals (held wildlife) and cargo. When the hull crosses a region border, everything moves in one `migrate` step. Validation then requires the vessel and everything aboard in the same region, and exactly one copy of each.

Commands go through `engine.command(s, peer, cmd, epochs)`, which refuses:

- a peer that does not own the affected regions;
- a stale authority epoch (test 5).

The host checks (`check-host.mjs --world natural6`) confirm that replicas agree on the transport rules.

## H. Checkpoints and migration

- **Mid-voyage restore.** The natural6 checkpoint is restored and continued. The replay digest of a restored run equals the uninterrupted run (test 4).
- **Real host** (`npm run test:m2-host`):
  1. Fork a host from a mid-voyage checkpoint and resume.
  2. SIGKILL the process.
  3. Recover on restart and resume.
  4. Check that the vessel, crew and cargo are unchanged and no step exceeds the fence, and that the odometer keeps increasing.
- **Tampering refused**: overload, a duplicate boarding and lost cargo (test 8).
- **Migration** (`world:migrate --model natural6`, `check-world-migration.mjs natural6`):
  - natural5 → natural6 adds an empty fleet record;
  - going back to natural5 is refused while anyone or anything is aboard, and otherwise drops the empty record;
  - NPC identity and memory are unchanged.

## I. Performance

### Worlds without vessels

natural5 against natural6 (wildlife-bench, R 128, 120 ticks). Whichever world runs first in a process pays JIT warm-up, so both orders were measured:

| Order | First world (p50 / p95) | Second world (p50 / p95) |
|---|---|---|
| natural5, natural6 | natural5 11.67 / 18.82 ms | natural6 8.86 / 10.38 ms |
| natural6, natural5 | natural6 12.84 / 20.88 ms | natural5 8.70 / 10.54 ms |

There is no measurable difference. Snapshots are 29 189 → 29 625 bytes (+436, the empty fleet record).

### Vessel scenarios (`npm run m2:scenarios`)

| Scenario | Ticks | Engine tick p50 / p95 | Largest step |
|---|---|---|---|
| SAILBOAT (R 128) | 1 017 | 17.0 / 53.9 ms | 4.89 m |
| BOAT (R 128) | 121 | 10.9 / 14.4 ms | 1.69 m |
| RAFT (R 512) | 130 | 15.8 / 22.9 ms | 0.83 m |

Isolated `stepTransport`, one underway sailboat with 2 passengers and 4 cargo entries, 200 ticks from the mid-voyage checkpoint:

- p50 8.6 ms, p95 90.4 ms, max 115 ms.
- The slow ticks (45–63 ms each in a per-tick profile) are the ones where the hull is wedged on a shoal edge and the helm tries several refused moves, each checking 11 outline points over 4 substeps.

Command costs:

| Command | Median |
|---|---|
| voyage planning, intercontinental | 2.33 s (max 3.06 s) |
| voyage planning, coastal | 71 ms |
| walk | 7–45 ms |
| board / load / provision | 2.3–3.2 ms |
| disembark / unload | 4–5 ms |

Checkpoints are 27–35 KB (gzip 5.7–7.3 KB). Restore + seal of the mid-voyage checkpoint: 2.0 ms.

## J. Visual evidence

`python scripts/check-m2-visual.py` loads each authoritative checkpoint into the page (`window.__origins.load`) and places the camera relative to the vessel. The renderer:

- draws the hull from the authoritative pose (with draft from the payload and heel), choosing high / medium / low GLB by camera distance;
- puts passengers at their seats, animals at their pens and cargo stacks at their slots;
- interpolates between ticks over 900 ms (presentation only).

| View | Content |
|---|---|
| [vessels.webp](opt4r4m2/visual/vessels.webp) v01 | raft with 2 founders at its river berth (R 512) |
| v02 | boat with Kin-B1 and Hare-10 in pen 1 (the hare is small at this distance) |
| v03 | sailboat with 2 NPCs at the bow seats and 4 cargo entries (crates, sack, logs) |
| [cargo.webp](opt4r4m2/visual/cargo.webp) v04 | loading: the boat at C with the first log entry aboard |
| v05 | unloading at B: Kin-A2 ashore, 2 logs in the shore store |
| v06 | maximum capacity: 13 logs + 2 grain (296 / 300 kg) |
| v07 | rejected overload: same state after the refused load (nothing added or dropped) |
| [voyages.webp](opt4r4m2/visual/voyages.webp) v08 | raft at the downstream river berth after the voyage |
| v09 | boat at the coastal berth after the voyage |
| v10 | sailboat underway in open ocean (A → B) |
| v11 | sailboat berthed at CONTINENT_B |
| [authority.webp](opt4r4m2/visual/authority.webp) v12 | sailboat at its first region crossing (into E) |
| v13 | mid-voyage checkpoint (tick 77) restored in the page and advanced 5 ticks: still underway, hull moved 0.09 m by its own physics (the browser runs the same engine; continuation correctness is checked headless and in the host) |

Software rendering (SwiftShader, 1200 × 800, DESKTOP_HIGH) gives 4–21 fps and 128–318 k triangles per view: not GPU numbers (`visual-m2.json`).

Visual shortcomings:

- One cargo entry is drawn as one container, stacked per slot. 13 logs show as a single log model, not 13.
- The NPCs aboard stand in their idle pose (there are no seated clips).
- A small dark oarlock box on the boat hull.

Assets (`scripts/assets/generate.py`, Blender 4.3, CC0, PBR):

- `raft-01`, `boat-01` and `sailboat-01`:
  - three LODs each (triangles: raft 1 200 / 904 / 694, boat 1 984 / 888 / 314, sailboat 2 136 / 978 / 380);
  - bounds collision;
  - boarding, seat, pen and cargo anchors in `catalog.json`, cross-checked against `vesselCatalog` by a unit test.
- `crate-01`, `sack-01` and `basket-01` (cargo).
- The 25 earlier entries are byte-identical.

## Tests (final run on this branch)

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | 279 / 280: the only failure is the known `embodiment.test.ts` 5000 ms timeout under load (also in the baseline); it passes when run alone. `tests/m2.test.ts` 10 / 10 |
| `npm run build` | PASS |
| `npm run test:host-cli` | PASS |
| `npm run assets:validate` | PASS (31 assets, 93 files, 7 868 804 bytes, max 7 162 triangles) |
| `npm run test:host` | PASS |
| `npm run test:ecology-host` | PASS |
| `npm run test:m2-host` | PASS: mid-voyage checkpoint at tick 77 (30 626 bytes); host ticked 77 → 117; SIGKILL; recovery restarted at tick 118 and continued to 149; odometer 10.0 → 47.2 m, still underway |
| `node scripts/check-world-migration.mjs natural6` | PASS (including natural5 → natural6 → natural5) |
| `node scripts/check-world-migration.mjs natural5` | PASS |
| `node scripts/check-host.mjs --ecology --world natural6 --radius 128` | PASS (13 checks) |
| Byte fixtures (`tests/fixtures/*`) | unchanged, not regenerated |

`tests/flora.test.ts` "collision proxies follow the catalog collision metadata" was scoped:

- Vessel and cargo GLBs carry `bounds` collision metadata, but flora never places them, so the test now asserts they have **no** flora footprint.
- The authoritative hull collision is the 11-point outline from `vesselCatalog`. The GLB bounds of `boat-01` are 4.9 m wide because of the oars.

## K. Limitations and open items

- **SwiftShader only.** No physical GPU, Android or iPhone measurements.
- **Voyage planning is synchronous** in a command (2–3 s intercontinental). It must move to a worker or an incremental planner before live use.
- **Shoal wedging.** The planner's clearance (centre + turning circle) is looser than the 11-point hull check. The sailboat was refused 26 times on one shoal edge (no damage), and those ticks cost 45–63 ms. Next step: plan with the same hull outline.
- **Raft voyage** follows the river (21 m class) rather than bank-to-bank: the opposite bank had no safe landing near the chosen berths.
- **No NPC decision-making for vehicles.** Voyages, boarding and loading are host commands. Policies get no vehicle actions yet (no vehicle RL, as required).
- **Two bodies can land at the same point.** Landing does not reserve space against another body landing there.
- **Energy regen** is a simple per-tick refill while moored at a shore with crew.
- **The animal choice is scenario-specific.** The boat carries Hare-10 because the nearer ibex had no walkable route and a deer is too large for a boat.

## L. Readiness for OPT.5

The transport layer is authoritative, fenced, checkpointed and migrated, with real assets. Open items to settle before OPT.5:

- asynchronous planning;
- planning with the hull outline;
- landing reservation;
- physical-device measurements.

OPT.5 and 12A.2 have **not** been started.

## Reproduction

```bash
npm run typecheck && npm test && npm run build
npm run test:host-cli && npm run assets:validate && npm run test:host && npm run test:ecology-host
npm run test:m2-host
node scripts/check-world-migration.mjs natural6
node scripts/check-host.mjs --ecology --world natural6 --radius 128
npm run m2:scenarios -- m2-evidence/checkpoints
npm run preview &   # port 4173
PREVIEW_URL=http://localhost:4173/ SCREENSHOT_DIR=m2-evidence python scripts/check-m2-visual.py
```
