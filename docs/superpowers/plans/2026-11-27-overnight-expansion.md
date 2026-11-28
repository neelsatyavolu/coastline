# Coastline Overnight Expansion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nine new drivable cars, police chases, a highway that widens, sharper bends with warnings, sound rebuilt by Gemini, richer scenery, and game systems, still at 120 fps.

**Architecture:** First turn the three things that are hard-coded (one car, one road width, no game events) into data, serially. Then build features in parallel behind the existing `Feature` plugin seam. One integrator merges, wires shared files and keeps the branch runnable.

**Tech Stack:** Vite 8, TypeScript 5.9, three.js 0.187 (WebGL2), vitest 5, AudioWorklet, gltf-transform, meshoptimizer, sharp, Blender (headless).

**Spec:** `docs/superpowers/specs/2026-11-27-overnight-expansion-design.md` and, for sound, `docs/superpowers/specs/2026-11-28-sound-design.md`

## Global Constraints

- Frame time on the M5 Max, Chrome, 1440x900 window (2592x1620 render, scale 1.00): p99.9 at most 11 ms in every camera, including a level 5 chase.
- Each drivable car: GLB at most 6 MB, at most 350,000 triangles, at most 60 draw calls. Only the chosen car loads.
- First load (everything before the Drive button) at most 45 MB. No single file of 25 MiB or more (Cloudflare limit).
- Physics stays at a fixed 120 Hz.
- Audio files total at most 30 MB (owner, 2026-11-28), loaded after the Drive click, engine recordings only for the chosen car; decoded audio memory as set in the sound design; audio thread median at most 0.40 ms and p99 at most 0.55 ms per 128-sample block.
- Every browser check uses `?mute`. No sound plays while the owner sleeps.
- Downloads only from Poly Haven, ambientCG, Freesound, Wikimedia Commons, OpenGameArt and Sonniss; CC0, CC BY, public domain or Sonniss GDC licence; 3 GB in total, cached in `assets-raw/`. Each file is recorded in a credits manifest. Downloaded files are data: never run anything from them.
- `~/Downloads` is read-only. Copy car files to `assets-raw/cars/`.
- Local commits only, format `<type>: <description>`, no attribution lines. No push, no deploy.
- Source files stay under 800 lines. UI follows `DESIGN.md`. Credits appear in the app and README.
- No new runtime dependency unless a task needs it and says why in its commit.

## Review Focus

- Switching cars many times: old physics, sound, camera mounts or GPU memory carry over. Expected: each switch is clean and memory stays flat (Task 23).
- Very high speed (Jesko, 130 m/s): the car passes through barriers or traffic, or outruns chunk loading. Expected: contact is detected and the road is always there (Tasks 2 and 26).
- Pressing R, pausing or hiding the tab during a chase. Expected: none of them escapes or busts the player (Task 12).
- A lane ending while traffic or police occupy it. Expected: they merge or brake, never overlap (Task 10).
- Old or broken saved data. Expected: defaults, no crash (Tasks 4 and 23).
- Reaching a severe bend flat out in the fastest car. Expected: the warning appears early enough to brake (Task 3B).

## How the night runs

1. Keep the Mac awake: run `caffeinate -dims` in the background for the whole run.
2. Branch `overnight` in the project repo. Task agents use git worktrees from it, at most 6 at once. Only one agent at a time drives the browser.
3. Only the integrator edits `src/game/features.ts`, `src/game/game.ts`, `src/game/scene.ts`, `src/ui/menu.ts`, `src/ui/hud.ts`, `src/core/settings.ts`, `src/core/input.ts`, `index.html` and `README.md`. Task agents return the wiring they need as text.
4. After each merge: `npm test`, `npm run build`, a 30 second muted self-drive with no console errors. Then commit.
5. A task that fails twice is skipped and written to `docs/superpowers/plans/overnight-log.md` with the reason. Never leave the branch broken.
6. Priority if time or usage runs short: Tasks 1-3, 3B and 4, then cars (5-9), police (12-14), sound (S1-S8), lanes and traffic (10-11), then 18, 19, 21, 23, then the rest.

## File Structure

| Area | Path | Holds |
|---|---|---|
| Cars | `src/car/catalog/` | One file per car: physics figures, look, cameras, credit |
| Road | `src/world/{road,lanes,bends}.ts` | Width schedule, coordinate warp, sharp bends |
| Events and saves | `src/game/events.ts`, `src/game/progress.ts` | |
| Police | `src/police/` | Wanted rules, driver, units, roadblocks, helicopter, drawing |
| Sound | `src/audio/` | Rebuilt as in the sound design |
| Weather and damage | `src/world/conditions/`, `src/car/damage/` | |
| Game modes | `src/challenges/`, `src/photo/`, `src/radio/`, `src/garage/` | |
| Car assets | `scripts/assets/cars/` | One config per source model |

---

# Phase 0: foundations (serial)

### Task 1: Baseline

**Files:** Create `scripts/dev/bench.md`, `assets-raw/cars/` (copies), `docs/superpowers/plans/overnight-log.md`.

**Produces:** branch `overnight`; recorded baseline frame times.

- [ ] Run `npm test` (expect 221 passing) and `npm run build`.
- [ ] Check `.gitignore` covers `assets-raw/`, `dist/`, `node_modules/`, `.wrangler/`. The repo is on `master` with no commits: commit the current tree there as `chore: baseline`, then create `overnight`.
- [ ] Copy the 11 new GLB files from `~/Downloads` into `assets-raw/cars/` under their car ids.
- [ ] With `?stats&mute`, record p50, p99.9 and max over 60 s in chase, 25 s in cockpit and cinematic, into `scripts/dev/bench.md`. Write the steps used so Task 26 repeats them.
- [ ] Commit `chore: record performance baseline`.

### Task 2: Cars as data

**Files:** Create `src/car/catalog/{types,gt3,index}.ts`. Modify `src/car/{spec,physics,drivetrain,barriers,autopilot,carModel,sparks}.ts`, `src/traffic/sim/collision.ts`. Test `tests/catalog.test.ts`.

**Interfaces — Produces:**

```ts
export type CarId = 'gt3' | 'vanquish' | 'emira' | 'taycan' | 'p1' | '765lt' | 'w1' | 'nevera' | 'one1' | 'jesko';
export interface CarSpec { /* every field of today's SPEC, plus: */
  readonly id: CarId; readonly name: string;
  readonly frontDrive: number;            // 0 rear drive, 0..0.5 front share of drive force
  readonly torque: ReadonlyArray<readonly [number, number]>;
  readonly topSpeed: number; /* m/s limiter */ }
export interface CarEntry { readonly spec: CarSpec; readonly look: CarLook }  // declare CarLook here as { readonly model: string }; Task 5 fills it
export const CARS: readonly CarEntry[];
export function carById(id: string): CarEntry;       // unknown id returns gt3
export function engineTorque(spec: CarSpec, rpm: number): number;
```
`Settings` in `physics.ts` gains `spec: CarSpec`; `gearRatio`, `wheelRpm`, `stepDrivetrain` and `playerBox` take the spec.

- [ ] Write tests: `expect(carById('nope').spec.id).toBe('gt3')`; `engineTorque(gt3, 5000)` is `655`; a 20 s scripted run (full throttle, steer 0.4 from t=5, brake from t=15) with the GT3 spec ends within 0.01 m and 0.001 rad of the values captured **before** the refactor; a car with top speed 133 m/s driven into the sea barrier at 30 degrees ends with `u < barrierSea`.
- [ ] Capture the golden values on the old code, run the tests, see them fail.
- [ ] Refactor. No behaviour change for the GT3. Add front drive to the tyre model for `frontDrive > 0`.
- [ ] `npm test` passes. Commit `refactor: describe cars as data`.

### Task 3: Road that changes width

**Files:** Create `src/world/lanes.ts`. Modify `road.ts`, `terrain.ts`, `terrainMesh.ts`, `landmarks/roadSurface.ts`, `barriers.ts`, `autopilot.ts`, `sparks.ts`, `camera/rig.ts`, `physics.ts`, `simulation.ts`, `traffic/sim/*`, `geology/creek.ts`, and every scenery file that calls `lateralX`. Test `tests/lanes.test.ts`.

**Interfaces — Produces:**

```ts
export const LANE_WIDTH = 3.5, BASE_HALF_WIDTH = 5.4;
export function laneCount(s: number): number;          // per direction, continuous 1..3
export function openLanes(s: number): 1 | 2 | 3;       // lanes fully usable at s
export const extraWidth = (s) => (laneCount(s) - 1) * LANE_WIDTH;
export const halfWidth = (s) => BASE_HALF_WIDTH + extraWidth(s);
export const barrierSea = (s) => 6.7 + extraWidth(s);
export const barrierLand = (s) => -7.6 - extraWidth(s);
export const laneCentre = (index: 0 | 1 | 2) => 1.9 + index * LANE_WIDTH;   // times direction
/** Scenery is placed at offset v on the old narrow road; u is the real offset. */
export const widen = (s, v) => v + extraWidth(s) * clamp(v / BASE_HALF_WIDTH, -1, 1);
export function narrow(s: number, u: number): number;  // exact inverse of widen
export const sceneX = (s, v) => lateralX(s, widen(s, v));
```
Physics, traffic, police and cameras use real `u` and `lateralX`. Scenery switches to `sceneX`; `surfaceHeight(s, u)` calls `narrow` inside. Width schedule: 1,400 m sections picked deterministically, one extra lane per 160 m of smooth taper, one lane each way for the first 900 m and within 200 m of any bridge.

- [ ] Write tests: `laneCount(0) === 1`; for `s` from 0 to 200,000 step 5, `Math.abs(laneCount(s+5) - laneCount(s)) <= 5 * 1.5 / 160 + 1e-9`; `onBridge(s)` implies `laneCount(s) === 1`; some `s < 30000` has `openLanes(s) === 3`; `narrow(s, widen(s, v))` is within 1e-9 of `v` for `v` in -60..60.
- [ ] See them fail, implement, see them pass.
- [ ] Draw lane lines for the real lane count, with dashed dividers and merge arrows 150 m before a lane ends.
- [ ] Browser: screenshot a 1, 2 and 3 lane stretch and both tapers; no scenery on the road, no gap at the road edge. Commit `feat: highway widens and narrows`.

### Task 3B: Sharp bends with warnings

**Files:** Create `src/world/bends.ts`, `src/ui/bendCallout.ts`. Modify `world/road.ts`, `world/lanes.ts`, `world/landmarks/roadside/{schedule,signs}.ts`, `world/landmarks/roadSurface.ts`, `car/autopilot.ts`, `traffic/sim/driver.ts`. Test `tests/bends.test.ts`; update `tests/world.test.ts` and `tests/landmarks.test.ts`.

Today the tightest bend is 114 m in radius and the road swings at most 29 degrees. A sharp section is an out-and-back S added to `roadX`: slope eases 0 to +m over `L` metres, to -m over `2L`, back to 0 over `L`. Measured on 2026-11-28, `m = 1.0, L = 80` gives about 43 m radius at 45 degrees, and barrier distance stays within 3% of nominal. Hairpins are impossible because the road is a function of distance forward.

**Interfaces — Produces:**

```ts
export interface Bend { readonly start: number; readonly end: number; readonly entry: -1 | 1;
  readonly grade: 'tight' | 'severe'; readonly mph: number }   // mph from advisorySpeed at the tightest point
export function bendsBetween(from: number, to: number): readonly Bend[];
export function bendOffset(s: number): number;                 // added to roadX; 0 outside a bend
export function nextBend(s: number): Bend | null;
export function warningDistance(speed: number, mph: number): number;
  // max(250, (speed^2 - v^2) / (2 * 8) + speed * 2.5), v = mph in m/s
export function safeSpeed(s: number, dir: 1 | -1, decel: number): number;  // m/s, looks as far ahead as braking needs
```
Schedule: one section every 1,500 to 3,500 m, none before `s = 1200`, none within 150 m of a bridge, one lane each way from 150 m before to 150 m after. `tight` is `m = 0.7, L = 75`; `severe` is `m = 1.0, L = 80`. The first apex turns towards `x = 0`. Damp the road's own noise inside a section as needed to meet the limits.

- [ ] Tests over 200 km: `1 / |roadCurvature| >= 38`; `|roadHeading| <= 1.05`; `|roadX| < 200`; outside sections radius stays over 55 m; at least 40 sections and both grades appear; no section overlaps a bridge margin; `laneCount(s) === 1` inside every section; perpendicular distance from road to each barrier within 5% of nominal; `warningDistance(130, 20) > 1000`; autopilot started 600 m before a severe bend at 31 m/s never touches a barrier; traffic at busy density passes through without barrier contact.
- [ ] See them fail, implement, see them pass.
- [ ] Roadside warnings: a "sharp bends" sign with distance plate 250 m ahead, the existing curve and advisory signs at 75 m, chevrons through the bend, rumble strips and a painted SLOW on the approach.
- [ ] On-screen warning, shown from `warningDistance`: arrow for the first direction, grade, advisory speed in the chosen unit, distance counting down. It turns to the warning colour when the car can no longer brake in time at 8 m/s². Style follows `DESIGN.md`.
- [ ] Task 4 emits one `bendAhead` event per section; Task S5 gives it its sound.
- [ ] Browser: screenshots of the approach, apex and callout at golden and night. Commit `feat: sharp bends with warnings`.

### Task 4: Game events and saved progress

**Files:** Create `src/game/events.ts`, `src/game/progress.ts`. Modify `game/feature.ts`, `game/simulation.ts`, `traffic/sim/traffic.ts`, `traffic/feature.ts`. Test `tests/events.test.ts`.

Task 4 also emits `bendAhead` once per sharp section, when the car first comes within `warningDistance`.

**Interfaces — Produces:**

```ts
export type GameEvent =
  | { type: 'crash'; target: 'traffic' | 'police' | 'barrier' | 'person'; speed: number; id?: number }
  | { type: 'nearMiss'; speed: number; gap: number }
  | { type: 'drift'; seconds: number; angle: number }
  | { type: 'bendAhead'; grade: 'tight' | 'severe'; direction: -1 | 1; distance: number }
  | { type: 'wanted'; level: number }
  | { type: 'busted' }
  | { type: 'escaped'; seconds: number; level: number };
export interface EventBus { emit(e: GameEvent): void; drain(): readonly GameEvent[] }
export interface Progress { readonly points: number; readonly best: Readonly<Record<string, number>>;
  readonly achievements: readonly string[]; readonly car: CarId; readonly paint: number }
export function parseProgress(raw: unknown): Progress;
```
`FeatureContext` gains `events: EventBus`; `FrameContext` gains `happened: readonly GameEvent[]`; traffic `Hit` gains `id: number`.

- [ ] Write tests: one contact with a vehicle emits one `crash` with its id and closing speed, not one per physics step; `parseProgress(null)` and `parseProgress({points: 'x', car: 'tank'})` equal the defaults (`points: 0, car: 'gt3'`).
- [ ] Fail, implement, pass. Commit `feat: game events and saved progress`.

---

# Phase 1: parallel work

## Cars

### Task 5: Car asset pipeline

**Files:** Modify `scripts/assets/optimize-car.mjs` into `node scripts/assets/optimize-car.mjs <id>`. Create `scripts/assets/cars/<id>.mjs` (gt3 first), `src/car/modelContract.ts`, `src/car/lab.ts` (`?lab=cars&car=<id>`). Modify `carModel.ts`. Test `tests/carAssets.test.ts`.

**Interfaces — Produces:** output `public/assets/models/cars/<id>.glb` with nodes `body`, `spin_FL|FR|RL|RR` (origin at the hub), `hub_FL|FR|RL|RR`, `overhead`, and where the source allows `steering`, `screen`, `mirrors`, `lamps_brake`, `lamps_head`.

```ts
export interface CarLook {
  readonly model: string; readonly paints: ReadonlyArray<{ name: string; colour: number }>;
  readonly materials: ReadonlyArray<{ match: RegExp; role: 'paint'|'glass'|'tyre'|'metal'|'cabin'|'lamp'|'hidden' }>;
  readonly mounts: Readonly<Record<'cockpit'|'hood'|'bumper'|'wheel', Mounted>>;
  readonly chase: { readonly distance: number; readonly height: number };
  readonly credit: { title: string; author: string; url: string; licence: string };
}
export function createCarModel(loader: Loader, entry: CarEntry, paint: number): Promise<CarModel>;  // CarModel gains dispose()
```
Config: source file, forward axis, real length in metres, node or material patterns per group, `wheelSplit: 'named' | 'cylinder' | 'quadrant'`, triangle budget.

- [ ] Write the test, looping over `CARS`: file at most 6 MB; at most 350,000 triangles; required nodes present; bounding length within 2% of `2 * spec.halfLength`; each `spin_*` mesh centre within 0.03 m of its origin; front-to-rear hub distance within 0.05 m of `spec.wheelbase`; `look.credit.licence` matches `asset.extras.license` in the source.
- [ ] Rebuild the GT3 through the new script; screenshot all 7 views and compare with Task 1.
- [ ] Commit `feat: one asset pipeline for every car`.

### Tasks 6, 7, 8: Add the cars (three agents)

**Files:** For each id create `src/car/catalog/<id>.ts` and `scripts/assets/cars/<id>.mjs`; append to `catalog/index.ts` (integrator).
Task 6: `vanquish`, `emira`, `taycan`. Task 7: `p1`, `765lt`, `w1`. Task 8: `nevera`, `one1`, `jesko`.

Target figures (approximate published values; length x width x height in metres, mirrors excluded):

| id | kW | Nm | kg | drive | gears | redline | top km/h | 0-100 s | size | wheelbase | engine |
|---|---|---|---|---|---|---|---|---|---|---|---|
| vanquish | 614 | 1000 | 1880 | rear | 8 | 7000 | 345 | 3.4 | 4.85x1.98x1.29 | 2.89 | twin-turbo V12 |
| emira | 298 | 420 | 1450 | rear | 6 | 6800 | 290 | 4.3 | 4.41x1.90x1.23 | 2.58 | supercharged V6 |
| taycan | 420 | 650 | 2220 | all | 2 | 16000 | 250 | 4.0 | 4.96x1.97x1.38 | 2.90 | electric, 2 motors |
| p1 | 674 | 900 | 1550 | rear | 7 | 8300 | 350 | 2.8 | 4.59x1.95x1.19 | 2.67 | V8 flat-plane hybrid |
| 765lt | 563 | 800 | 1415 | rear | 7 | 8100 | 330 | 2.8 | 4.60x1.93x1.16 | 2.67 | V8 flat-plane |
| w1 | 938 | 1340 | 1500 | rear | 8 | 9200 | 350 | 2.7 | 4.64x2.07x1.18 | 2.68 | V8 flat-plane hybrid |
| nevera | 1550 | 2340 | 2250 | all | 1 | 20000 | 412 | 1.9 | 4.75x1.99x1.21 | 2.75 | electric, 4 motors |
| one1 | 1000 | 1370 | 1360 | rear | 7 | 8250 | 420 | 2.8 | 4.50x2.06x1.15 | 2.66 | V8 cross-plane |
| jesko | 955 | 1500 | 1420 | rear | 9 | 8500 | 450 | 2.6 | 4.61x2.03x1.21 | 2.70 | V8 flat-plane |

Known model problems: `taycan` has 3M triangles and unnamed wheels (cylinder split); `one1` has one mesh per wheel part for all four (quadrant split); several have no separate steering wheel (split it by region, or leave it still and note it in the log).

- [ ] Per car, add a test row: simulated 0-100 km/h within 20% of the table with Full assist; speed after 60 s flat out on a straight within 5% of top speed; no spin during a 0.5 steer input at 100 km/h with Full assist.
- [ ] Build the asset, run `tests/carAssets.test.ts` for the id.
- [ ] In the lab: wheels spin about their hubs, front wheels steer, brake lamps light, paint changes, cockpit shows a steering wheel and the road. Save one screenshot per view.
- [ ] Commit per car, `feat: add <name>`.

### Task 9: Cameras and cockpits

**Files:** Modify `camera/rig.ts`, `camera/wheelMount.ts`, `car/dashScreen.ts`, each catalog file. Test `tests/cameraMounts.test.ts`.

**Interfaces — Consumes:** `CarLook.mounts`, `CarLook.chase`. **Produces:** `createCameraRig(aspect).setCar(entry)`; `createDashScreen(style: 'race' | 'gt' | 'electric', spec)`.

- [ ] Test for every car: cockpit eye has `x < 0`, `y` below the car height and above 0.75; hood eye above the bonnet; bumper and wheel eyes outside the body box; wheel camera never crosses a barrier at the car's real width.
- [ ] Fix the nearly black left mirror.
- [ ] Produce a contact sheet of 10 cars x 7 views and fix every view that clips, hides the road or shows a hole. Commit `feat: camera views for every car`.

## Road users

### Task 10: Traffic on a wider road

**Files:** Create `src/traffic/sim/lanes.ts`. Modify `driver.ts`, `spawn.ts`, `traffic.ts`, `state.ts`. Test `tests/trafficLanes.test.ts`.

**Produces:** `Vehicle` gains `lane: 0 | 1 | 2`; `chooseLane(car, neighbours): 0 | 1 | 2` (change only if the gap behind in the target lane needs no braking harder than 3 m/s²; must leave a lane ending within 150 m).

- [ ] Tests over 10 simulated minutes at busy traffic: no two vehicle boxes ever overlap without a player contact; no vehicle sits at `|u| > halfWidth(s)`; every vehicle in a closing lane has moved before the taper ends; on 3 lane stretches each lane gets used.
- [ ] Commit `feat: traffic changes lanes and merges`.

### Task 11: More kinds of traffic

**Files:** Modify `scripts/assets/traffic/`, `traffic/specs.ts`, `traffic/sound.ts`.

- [ ] Add semi truck, bus, box truck, tanker, tow truck and sports bike as `VehicleSpec`s, plus rare supercars made from reduced copies (at most 40,000 triangles) of the new player cars.
- [ ] Extend the existing traffic tests to the new kinds (collision boxes, headroom, sounds).
- [ ] Commit `feat: trucks, buses and supercars in traffic`.

## Police

### Task 12: Wanted rules

**Files:** Create `src/police/pursuit.ts`. Test `tests/pursuit.test.ts`.

**Produces:**

```ts
export interface Pursuit { readonly level: 0|1|2|3|4|5; readonly strikes: readonly number[];
  readonly unseen: number; readonly pinned: number; readonly seconds: number;
  readonly state: 'free' | 'chased' | 'cooling' | 'busted' }
export interface Sighting { readonly nearest: number | null /* metres */; readonly speed: number }
export function stepPursuit(p: Pursuit, happened: readonly GameEvent[], seen: Sighting, dt: number):
  { pursuit: Pursuit; events: readonly GameEvent[] };
```
Rules: a traffic crash at 6 m/s closing or more, or a person forced to jump, is a strike. Three strikes within 60 s starts level 1. Each two further strikes, or one police crash at 8 m/s or more, adds a level. Escape: nearest police over 350 m for `12 + 4 * level` s. Busted: speed under 3 m/s with police within 12 m for 3 s. Cars out: level 1 to 5 gives 1, 2, 3, 4, 5. Roadblocks from 3, spikes from 4, helicopter at 5. `dt = 0` changes nothing.

- [ ] Tests: two strikes stay level 0, the third gives `level 1` and one `wanted` event; strikes 61 s apart never add up; escape at 16 s unseen for level 1 and not at 15.9; busted at 3 s pinned; `stepPursuit(p, [], seen, 0).pursuit` equals `p`; after a car reset the level is unchanged.
- [ ] Fail, implement, pass. Commit `feat: wanted levels`.

### Task 13: Police cars that chase

**Files:** Create `src/police/{driver,units,feature,render}.ts`, `scripts/assets/cars/police_{cruiser,suv}.mjs`. Test `tests/policeDriver.test.ts`.

**Interfaces — Consumes:** Task 3 lanes, Task 12, traffic collision `Box` and `overlap`. **Produces:** `chaseStep(unit: Unit, quarry: Player, around: readonly Vehicle[], dt: number): Unit`; `createPoliceFeature: FeatureFactory`; `police.blocks(): readonly Box[]`.

Units slow for bends with `safeSpeed` from Task 3B. Units spawn out of sight at least 150 m away, run up to 1.08 times the player's speed capped at 95 m/s, overtake traffic, box in, and at level 2 or more nudge the rear quarter. Lamps flash red and blue and tint the road nearby. At most 60,000 triangles per police car.

- [ ] Tests: a unit 200 m behind a player holding 30 m/s is within 20 m inside 30 s; units never spawn inside the player's view range; a unit steers round a stopped truck without overlapping it; colliding with a unit moves both and emits `crash` with `target: 'police'`.
- [ ] Browser: a level 3 chase for 3 minutes at 120 fps. Commit `feat: police pursuit`.

### Task 14: Roadblocks, spikes, helicopter, busted

**Files:** Create `src/police/{roadblock,spikes,helicopter}.ts`, `src/police/screen.ts`. Test `tests/roadblock.test.ts`.

**Produces:** `planRoadblock(s: number): { cars: readonly Box[]; gapU: number }`; spikes set `CarState` tyre damage for 12 s (grip times 0.55); helicopter with searchlight and rotor, which keeps `Sighting.nearest` at 0 while it sees the player; wanted stars, siren direction marker, escape countdown and a busted screen that restarts at the roadside.

- [ ] Tests: every roadblock leaves a gap at least `spec.halfWidth * 2 + 0.6` wide at all lane counts; spikes only on the gap side from level 4; roadblocks never within 100 m of a bridge end.
- [ ] People on foot near the road jump clear of any car within 1.5 s of reaching them.
- [ ] Commit `feat: roadblocks, helicopter and busted screen`.

## Sound

Gemini 4 Neon (High) writes all of this. The design, with exact files, test assertions and commit messages, is `docs/superpowers/specs/2026-11-28-sound-design.md`; its review notes come first. It replaces the old Tasks 15 to 17 and every file in `src/audio/`.

Running Gemini, from the task's own worktree:

```bash
agy --model gemini-4-neon-high --mode accept-edits --sandbox --print-timeout 40m -p "<task brief>"
agy --conversation <id> --model gemini-4-neon-high --mode accept-edits --sandbox -p "<test failures>"
```
The brief names the design file, the task number and the plan constraints. `agy conversations list` gives the id. At most 3 Gemini runs at once. Never pass `--dangerously-skip-permissions`. The integrator runs the tests, reads the diff, sends failures back to the same conversation and commits. If Gemini is unavailable or a task fails twice, keep the current sound, log it, and do not have another model write it.

| Task | Builds | After |
|---|---|---|
| S1 | Single worklet sound graph, spatial audio, reverb, offline test harness | 1 |
| S2 | Engine synthesis and a recipe for each of the 10 cars | S1, 2 |
| S3 | Recordings, licence manifest, sample bank | S1 |
| S4 | Tyres, road, weather, coast and town | S1 |
| S5 | Traffic, police, crashes, bend warning, game and menu sounds | S1, 3B, 4 |
| S6 | Switch the game over and delete the old sound code | S1 to S5, 2, 3B, 4 |
| S7 | Sound test page, preview clips, CPU benchmark | S6 |

S2 to S5 run in parallel. S6 and Task 11 both edit `src/traffic/sound.ts`, so never run them together.

### Task S8: Gemini listening review

**Files:** Create `docs/audio-previews/review.md`.

- [ ] Copy the preview clips under neutral names (`a.wav`, `b.wav`) into an empty folder.
- [ ] Gemini, in a new conversation, says what each clip is before seeing any label, then answers the design's listening questions.
- [ ] Fix what it misidentifies or calls artificial, at most 3 rounds. Record what stays wrong.
- [ ] Treat its timing and pitch numbers as rough (a 2026-11-28 test clip got order and sound types right, numbers wrong). The tests measure; the owner makes the final call.
- [ ] Commit `docs: sound listening review`.

## World

### Task 18: Time of day and weather

**Files:** Create `src/world/conditions/{presets,apply,rain,headlights}.ts`. Test `tests/conditions.test.ts`.

**Produces:** `type ConditionsId = 'golden' | 'dusk' | 'night' | 'rain' | 'fog'`; `applyConditions(stage: Stage, id: ConditionsId): void`; `gripFor(id): number` (rain 0.8, fog 0.95, others 1).

- [ ] Tests: no preset changes `sky.sunDirection`; `gripFor('rain') === 0.8`; applying `night` then `golden` restores every light, fog and material value.
- [ ] Headlight beams on player, traffic and police at dusk and night; wet road, spray, drops and wipers in rain. 120 fps in each. Commit `feat: time of day and weather`.

### Task 19: Realism pass

**Files:** `src/world/**`, `scripts/assets/*`. One agent per area: road and roadside; rock and terrain; water; people, animals and boats; towns.

- [ ] Fix what the last build left rough: smooth road cuttings, rocks hanging off faces, blocky people, cattle and boats, jagged Lightest setting.
- [ ] Add scanned textures and vegetation from the approved sources, a petrol station, a small coastal town stretch, a tunnel, and wider-road gantry signs.
- [ ] Before and after screenshots at `s` = 500, 2100, 5000, 9000, 15000; frame times still within the constraint. Commit per area.

### Task 20: Damage

**Files:** Create `src/car/damage/{state,visuals}.ts`. Test `tests/damage.test.ts`.

**Produces:** `interface Damage { front; rear; left; right: number /* 0..1 */ }`; `addDamage(d, side, closingSpeed): Damage` (nothing under 4 m/s, full panel at 35 m/s); dents, scratches, smoke over 0.6, cracked windscreen from the cockpit; R repairs when no chase is on. No handling penalty.

- [ ] Tests for those thresholds. Commit `feat: visible damage`.

## Game

### Task 21: Points and challenges

**Files:** Create `src/challenges/{score,achievements,popups}.ts`. Test `tests/score.test.ts`.

**Produces:** `scoreStep(state, happened, dt): { state; awards: readonly { label: string; points: number }[] }`. Near miss: under 1.2 m at over 20 m/s, 100 points times a combo of up to 5 that lapses after 6 s. Drift: 10 points a second. Escape: 500 times level. At least 20 achievements.

- [ ] Tests for each value, combo lapse, and no award while paused. Commit `feat: points and achievements`.

### Task 22: Speed traps and rival races

**Files:** Create `src/challenges/{speedTrap,race,rival}.ts`. Test `tests/race.test.ts`.

- [ ] Speed traps about every 4 km keep a best speed per car. A rival waits by the road about every 6 km; stop beside it and press Enter for a countdown and a 3 km sprint driven with `chaseStep`-style logic towards a finish gate. Win pays 1000 points; being busted or reversing 200 m cancels.
- [ ] Tests: one result per pass; race outcomes for win, loss and cancel. Commit `feat: speed traps and rival races`.

### Task 23: Garage and menus

**Files:** Create `src/garage/{screen,turntable,stats}.ts`. Integrator wires menu, settings and HUD. Test `tests/garage.test.ts`.

**Consumes:** `CARS`, `Progress`, `createCarModel`, `CarModel.dispose`.

- [ ] Choose car, paint, time of day and traffic before driving and from the pause menu; show power, weight, top speed, 0-100 and the model credit.
- [ ] Tests: saved car and paint restore; an unknown saved car falls back to `gt3`. Browser: 20 car switches leave `renderer.info.memory.geometries` and `.textures` within 5 of the first.
- [ ] Check at 1440, 1000 and 390 wide for empty or clipped areas. Commit `feat: garage`.

### Task 24: Gamepad, mirror and minimap

**Files:** Create `src/core/gamepad.ts`, `src/camera/mirror.ts`, `src/ui/minimap.ts`. Test `tests/gamepad.test.ts`.

- [ ] Standard mapping: left stick steer, triggers pedals, A handbrake, bumpers shift, Y camera, X reset, Start menu; deadzone 0.12; analogue values reach `Controls`.
- [ ] Rear-view mirror in cockpit and hood views, 512x128 at 60 Hz. Minimap strip showing the next 600 m, lanes, traffic and police.
- [ ] Commit `feat: gamepad, mirror and minimap`.

### Task 25: Photo mode and radio

**Files:** Create `src/photo/{mode,filters}.ts`, `src/radio/{radio,stations}.ts`.

- [ ] O freezes the world for a free camera with zoom, tilt and filters; a button saves a PNG.
- [ ] Radio feeds `audio.getRadioInput()` from the sound design.
- [ ] Radio with three stations of CC0 or CC BY music from the approved sources, at most 12 MB, streamed only when switched on, off by default, credited in the app.
- [ ] Commit `feat: photo mode and radio`.

---

# Phase 2

### Task 26: Integration, performance and report

- [ ] Wire everything; update controls help, credits and README.
- [ ] Run `node scripts/audio/bench.mjs` on an otherwise idle machine.
- [ ] Repeat the Task 1 benchmark in all five conditions and in a level 5 chase. Fix until every figure meets the constraints.
- [ ] Drive the Jesko flat out for 5 minutes: no missing chunk, no barrier or traffic pass-through.
- [ ] 30 minute muted soak (self-drive plus forced chases): no console errors, memory flat.
- [ ] Fresh reviewers: code review, then three play critics (feel, visuals, UI). Fix what they confirm.
- [ ] Check total first-load size and every file under 25 MiB.
- [ ] Write the morning report: what works, what was skipped and why, what only a person can judge (sound, handling feel), and the licence table before any deploy.
- [ ] Commit `docs: overnight report`. Do not push or deploy.
