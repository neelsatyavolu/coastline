# Town patrol overnight: plan for Dec 25, 12:00 AM to 12:30 PM

Status: **approved by the owner on Dec 24**, with the shift included and no deploy.

## What was asked

Make the patrol town look much nicer, fix bugs and UI issues, and make the game
much more fun.

## What is there now (checked Dec 24, 10:40 PM)

- Type check clean, 1,730 tests pass in 45 s.
- 92 changed or new files are uncommitted, covering about 12 days of deployed work.
- Runs at 101 to 121 fps on this Mac, drawing about 12 million triangles. Early in a chase
  the render scale dropped to 0.66 to hold the frame rate, which blurs the picture.

| Seen in the game | Cause in the code |
|---|---|
| Large bare lawns, and little on the sidewalks | `layout.ts` places only houses, malls, trees and lamps |
| Distant trees are smooth green balls beside detailed ones | `scene.ts` swaps to an icosahedron past 420 m (260 m in woods) |
| Houses read as plain boxes | One cube and one gable roof, scaled |
| Sidewalk is flush with the road, so there is no visible curb | `walkGeometry`, `walkMaterial` |
| Malls are one long box with flat signs | `facade.ts`, `placard()` |
| At night, street lamps glow but leave the road below them dark | Lamp heads are emissive only |
| The whole town is drawn even when it is behind you | Every town mesh sets `frustumCulled = false` |
| After an arrest you get a time and "press R" | `pursuit.ts` has two outcomes and nothing carries over |
| The opening chase has one suspect per cruiser, on the same street | `suspectFor()`, `START_S` |
| With self-drive on, the cruiser fell 1,600 ft behind and did 26 mph | `P` still works in patrol but does not chase |

Known from earlier work: about a quarter of 3-minute chases end with the suspect
wrecking itself.

## Order of work

The build pass should take me about 4 to 5 hours. That is an estimate, not a
measurement. The rest of the night goes to playing, judging and improving.

### 1. Safety and a way to see (12:00 AM, about 20 min)

- Commit the existing work as a local checkpoint, kept separate from tonight's.
- Record starting numbers: frame time, triangles, the 60 s and 180 s chase benches.
- Add a dev-only camera tour: 10 fixed spots (start, neighborhood, cul-de-sac, mall,
  junction, expressway, park, plus three at night or in rain), for before and after shots.

Check: rerunning the tour gives matching pictures.

### 2. The town (about 1 h 30 min)

1. **Make room first.** Split the town into tiles so only what is in view is drawn.
   Target: under 7 million triangles, render scale staying at 1.0.
2. **Streets.** Raised curbs, crosswalks, turn arrows, manholes, patches and tire marks.
3. **Houses.** Four or five shapes (L-shaped, two-storey with garage wing, ranch, hip
   roof), window trim, varied siding and roofs, better lawns.
4. **Fill the empty ground.** Hedges, flower beds, bins, hydrants, bus stops, benches,
   parked trailers, playgrounds and ball courts in the parks.
5. **Landmarks,** so you know where you are: gas station, diner, school, church,
   water tower, police station at the start.
6. **Malls.** Separate storefronts, awnings, lit signs, a roadside sign, shopping carts.
7. **Trees.** Replace the green balls with flat pictures of the real trees; no visible pop.
8. **Night and rain.** Pools of light under lamps, lit windows, wet reflections.

Check: before and after shots of all 10 spots at each step, and chase benches no worse.

### 3. Bugs and UI (about 1 h)

- Self-drive in patrol: make it chase the suspect.
- Reproduce and fix suspects that stall or wreck themselves with nobody near them.
- Sweep for: cars inside scenery, falling through curbs, stuck backup, stuck siren sound,
  pause or R during a chase, swapping cruisers mid-session.
- Pursuit panel: one clear line for what to do now, a gap bar and suspect damage bar.
- Turn arrow large enough to read at speed; off-screen marker for the suspect.
- Map: junctions, landmarks and street names.
- Start and pause screens at 1440, 1000 and phone width.

Check: every bug gets a failing test first where it can have one.

### 4. Fun (about 1 h 45 min)

The main change is a **shift**: a run of calls instead of one chase and a reset.

1. **Shift.** Dispatch gives a call, you catch or lose the suspect, and the next call comes
   in without a reload. A shift is 5 calls and gets a final grade. Best grade is saved.
2. **Different calls.** Street racer, stolen pickup that rams, getaway van, reckless driver
   who gives up when boxed in, and a hypercar as the last call. Calls start all over town.
3. **Score that rewards style.** Clean PIT, quick arrest, near misses; points lost for
   hitting traffic and property.
4. **Something to call on.** Spike strip and roadblock, each with a cooldown, placed at
   a junction ahead of the suspect.
5. **Consequences.** Cruiser damage carries between calls; the police station repairs it.
6. **Breakable scenery.** Fences, mailboxes, bins and hedges fly apart.
7. **Moments.** Slow-motion on the hit that ends a chase, and radio text from dispatch.

"One quick chase" and roadside patrol both stay.

Check: rules have unit tests; I play full shifts in the browser on both cruisers.

### 5. Play, judge, improve (until about 11:45 AM)

Repeat: play a full shift, take the tour, list the five worst things, fix them, run the
checks. Each round alternates between looks, feel and UI. If a round finds nothing worth
fixing, I stop early instead of adding things for the sake of it.

### 6. Finish (11:45 AM to 12:30 PM)

- Full tests, type check, production build, 10-minute muted soak with no console errors.
- Independent review of the night's diff; fix what is real.
- A short report: before and after pictures, what changed, what was cut, what to try first.

If time runs short, the order to keep is: town 1 to 4, bugs, shift with different calls,
night lighting, then the rest.

## Rules for the night

- Sound stays muted.
- Local commits after each working step. No push and no deploy without the owner's say.
- Only the patrol changes. Coast drive, races and the circuit must behave as before.
- Frame time no worse than tonight's starting numbers.
- New scenery is added after the existing placement in `layout.ts`: suspect routes depend
  on the current random order. Solid objects go into `ground.ts` too.
- Art is made in code or from free-licence sources already used (Poly Haven, ambientCG),
  with credits recorded.
- Anything that fails twice is dropped and written down, never left half-working.

## Approaches considered

| Way | Trade-off |
|---|---|
| **Improve the current town and add a shift (chosen)** | Keeps the tuned chase driving and its tests |
| Rebuild the town from a downloaded city pack | Fast to look at, but licences, style clash, and all driving and collision work redone |
| Looks only, no new game rules | Safest, but it stays one chase and a reset |

## For the owner to decide

1. Is the shift the kind of fun you want? (Default: yes.)
2. Deploy to coastline.n3el.dev at the end? (Default: no, you try it first.)
