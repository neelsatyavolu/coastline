# Coastline overnight expansion: design

## Intent

Turn Coastline from one car on a scenic road into a game worth replaying: a
garage of hypercars, police chases, a highway that widens and narrows, richer
sound and scenery, and reasons to keep driving. The work runs unattended
overnight.

## What was asked

1. Police come for you after you hit too many people or cars. They look real,
   they try to catch you, and you run.
2. Every car downloaded on 2026-11-27 is drivable, with its own camera views and
   everything else it needs.
3. Far more realistic sound.
4. A far more realistic map.
5. The highway sometimes widens and narrows.
6. All the suggested extras, plus more things that make it fun.
7. Sharper turns, with warning (added 2026-11-28).
8. Sound redesigned completely by Gemini, through the `agy` CLI with Gemini 4
   Neon High (added 2026-11-28).

## Goals

- 10 drivable cars (the AMG GT3 plus 9 new) and 2 police models.
- Each car has its own handling, engine sound, cockpit view and paint choices.
- Wanted levels 1 to 5 with pursuit cars, roadblocks, spike strips, a
  helicopter, escaping and being busted.
- One, two or three lanes each way.
- Points, challenges, speed traps, rival races, achievements.
- Time of day and weather, damage, gamepad, mirror, minimap, photo mode, radio.
- Still 120 fps on the owner's Mac.

## Non-goals

- Online multiplayer or any server.
- Open-world turn-offs. The road stays one endless route.
- Hairpins. The road is a function of distance forward, so it can swing about 55
  degrees either side but never double back.
- Touch driving on phones.

## Anti-goals

- Features that are on screen but do nothing.
- Frame rate traded for detail.
- Gore. People on foot jump clear and cannot be hurt.

## Decisions already made

| Question | Answer |
|---|---|
| Downloads | Poly Haven, ambientCG, Freesound, Wikimedia Commons, OpenGameArt, Sonniss. Free-to-use licences, 3 GB total |
| Parallel agents | Yes |
| Local git commits | Yes, as checkpoints. Nothing pushed |
| Live site | Unchanged until the owner has tried the new build and says to deploy |
| Car models | The owner's files in `~/Downloads` |

## Assumptions to correct if wrong

- "Hit too many people" means crashing into other drivers. Driving at someone on
  foot also counts, though they always get out of the way.
- "More cars", asked twice, means more drivable cars and more kinds of traffic.
- Every car is unlocked from the start. Points unlock paint colours, nothing else.

## Approaches

**Adding cars.** (a) One generic asset script driven by a small config per car,
checked by tests. (b) Clean each model by hand in Blender. (c) Load the raw
files. Chosen: (a). Hand edits can't be repeated or reviewed overnight, and the
raw files are up to 95 MB and 3 million triangles. Blender is a fallback for
splitting merged wheels.

**Variable road width.** (a) Author scenery in the current coordinates and push
it outward by the extra width through one function. (b) Rewrite every scenery
offset. (c) Paint extra lanes without moving anything. Chosen: (a). Scenery
already goes through `lateralX`, so the change stays in one place.

**Sound.** Gemini 4 Neon High owns it: design (2026-11-28), implementation and
listening review. The current sound code is replaced. Its approach: synthesised
engines with a separate recipe per car, recordings for tyres, crashes, sirens,
weather and the coast, and a self-made fallback for every recording. Claude
reviews the code and runs the numeric tests. Gemini can hear audio files: on a
test clip it named the sounds and their order correctly, with rough timings and
pitches, so it judges character and tests judge numbers. If Gemini is
unavailable, the work is logged and skipped, not written by another model.

**Sharp bends.** (a) Add out-and-back S sections to the road function, with
signs, an on-screen warning timed to the car's speed and a sound. (b) Tighten
the road everywhere. (c) Rebuild the road as a curve that can double back.
Chosen: (a). It keeps most of the road flowing, so a warning means something;
(c) would rewrite the world.

**Time of day.** All presets keep the current sun direction, because terrain
shadows are baked from it. Presets change sky, light colour and strength, fog,
wetness and lamps.

## Car sources, licences and risk

| Car | File in `~/Downloads` | Licence in the file | Note |
|---|---|---|---|
| Mercedes-AMG GT3 | in the game | CC BY-NC-SA 4.0 | |
| Aston Martin Vanquish Volante | `2025_aston_martin_vanquish_volante.glb` | CC BY-NC 4.0 | Convertible |
| Lotus Emira V6 | `2022_lotus_emira_v6.glb` | CC BY-NC-SA 4.0 | Listing says it is based on a Need for Speed model |
| Porsche Taycan | `porshe_taycan.glb` | CC BY 4.0 | 3M triangles, wheels unnamed |
| McLaren P1 | `mclaren_p1__www.vecarz.com.glb` | CC BY 4.0 | Uploader says models come from third parties |
| McLaren 765LT | `2022_mclaren_765lt.glb` | CC BY-NC-SA 4.0 | Node names suggest a game model |
| McLaren W1 | `2025_mclaren_w1.glb` | CC BY-NC-SA 4.0 | Node names suggest a game model |
| Rimac Nevera R | `rimac_nevera_r_2025__www.vecarz.com.glb` | CC BY-NC-SA 4.0 | Same uploader as the P1 |
| Koenigsegg One:1 | `koenigsegg_one_pro.glb` | CC BY 4.0 | All four wheels share one mesh |
| Koenigsegg Jesko | `2020_koenigsegg_jesko.glb` | CC BY 4.0 | Same uploader as the Emira |
| Police cruiser | `police_car.glb` | CC BY 4.0 | |
| Police SUV | `police_car_suv.glb` | CC BY 4.0 | |

A licence written by an uploader who did not make the model grants nothing. The
Emira, 765LT, W1, P1, Nevera R and Jesko may be taken from commercial games.
Using them locally is low risk. Publishing them can draw a takedown, so the
deploy decision stays with the owner. The project stays non-commercial.

## Left to the builder

Tuning numbers not pinned in the plan, shader and DSP internals, model split
heuristics, and menu layout within `DESIGN.md`.
