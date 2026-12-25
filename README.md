# Coastline

A driving game that runs in the browser: an endless Pacific coast highway, 22
cars to choose from, five skies from golden hour to night, rain and fog, and
other traffic. Built with Vite, TypeScript
and three.js on WebGL 2. The road and terrain are generated as you drive, and
sound runs in a single AudioWorklet combining real-time synthesis with streamed
engine and environment recordings.

This is a non-commercial fan project. It has no link to, and no endorsement
from, Mercedes-Benz, Mercedes-AMG, Red Bull, Aston Martin, Lotus, Porsche,
McLaren, Rimac, Koenigsegg, Ferrari, Toyota, Czinger or Pagani.

## Run it

You need Node 22.12 or newer and a browser with WebGL 2.

```sh
npm install
npm run dev          # http://localhost:5273
```

## Highway patrol

Open **Highway patrol** or `/?patrol`. **Start pursuit** puts you behind a
fleeing Supra. **Roadside patrol** parks you on the shoulder with the
emergency lights off. Click a passing car or use `Z` and `X` (D-pad left
and right) to cycle through drivers ahead. Press `Enter` (gamepad B) to
light up the car under the amber marker. A manual selection stays locked
for up to 300 m. If the marker clears, select another car. Drivers pass
even with ambient traffic off. Press `R` (X) to restart your chosen mode.

Pick the cruiser in the menu, or open `/?patrol=hellcat`: the Highway Patrol V8
(5.7 L Hemi, 149 mph) or the Charger SRT Hellcat Pursuit (707 hp supercharged
6.2 L, eight-speed, 196 mph with the light bar). The last one you drove is kept.

Both starts are in one large suburban town, about 5 km across: a ring
highway with a second highway through the middle, main roads with traffic
lights, and side streets that end in cul-de-sacs among about 2,500 houses
and strip malls. Only buildings, highway walls and tree trunks are solid.
Kerbs, sidewalks, lawns and parking lots can all be driven on, with less
grip on grass. The suspect picks a new road at each junction. If you miss
its turn, find another way round. The map turns with the cruiser and marks
the suspect in amber, backup in blue and traffic in white.

Drivers stop at red lights, move aside for police, brake and swerve for
anyone coming the wrong way down their lane, and honk. Suspects look for
gaps on both sides of the road and on the sidewalk. Against the Highway
Patrol V8 the quickest drivers aim for 135 mph and accelerate at about its
pace. Against the Hellcat they run as much faster as their own cars allow. Backup
follows and can ram a moving suspect when you pull ahead. Only you can
secure the stop. Self-driving and PIT assist are disabled.

Box the car in front and rear, or disable it through accumulated crash
damage. Stay stopped within 7 m for four seconds to finish the pursuit.
If the gap stays above 800 m for 15 seconds, the suspect escapes.

During a chase `Enter` (B) cycles Wail, Yelp, Piercer, Hi-lo, Rumbler (yelp over a low-frequency sweep you feel through the seat), Auto and Off.
Auto changes from wail to yelp near traffic. Hold `J` (left stick click)
for the air horn. Under `Esc`, Sirens adjusts police audio independently
of the master volume. Hi-lo and the air horn are synthesized.

The cruiser uses a 2019 Charger Pursuit 5.7 RWD reference. Its five-speed
gearing, acceleration, speed limiter and braking are calibrated against
[Michigan State Police testing](https://www.ojp.gov/pdffiles1/nij/nlectc/252820.pdf#page=46).
The [Charger manual](https://vehicleinfo.mopar.com/assets/publications/en-us/Dodge/2019/Charger/10055.pdf#page=125)
and [fleet brochure](https://www.stellantisfleet.com/content/dam/fca-fleet/na/fleet/en_us/shopping-tools/brochures-literature/docs/2019_FBG_Final.pdf#page=195)
guide the gauges and cabin. The unbranded traffic models use estimated
performance for their class. The supplied cruiser GLB lacks licence metadata.

## Play with friends

**Play with friends** on the start screen makes a link and copies it. Up to four
players share one road, each in their own car, and the cars are solid. Hits take
health and dent both cars; a car at zero is wrecked, comes back four seconds
later, and whoever rammed it scores. `T` jumps to a friend. A shared drive has no traffic, police, races or speed traps, because
each browser would simulate its own.

The relay is a Durable Object (`worker/index.ts`). To try it locally, run it
beside the dev server, then check it from a third terminal:

```sh
npm run relay                      # port 8787; `npm run dev` forwards /room to it
node scripts/dev/room-check.mjs    # relay checks
```

Production build:

```sh
npm run build        # type check, then bundle into dist/
npm run preview      # http://localhost:5274
```

Deploy to <https://coastline.n3el.dev> (Cloudflare static assets and the relay
Worker, needs a `wrangler login`). It uploads whatever is in the working folder:

```sh
npm run deploy
```

Checks:

```sh
npm test
npm run coverage
```

Add `?mute` to the address to start silent without changing the saved volume
(or `?mute&samples` in dev builds to load and decode audio samples silently),
and `?stats` for frame rate, render scale, draw calls, triangles and distance.

## Race the AI

**Race the AI** on the start screen opens race mode (`?race=easy`, `medium`,
`hard` or `insane`): three laps of Punta Brava, a 4.5 km closed circuit with a
long start straight, esses, a hairpin, a chicane and a long double-apex right,
with kerbs at the corners, gravel traps outside the slowest ones, painted paved
run-off outside the rest, and tyre walls all round. A pit building and race
control, grandstands full of people, a footbridge, advertising boards, braking
boards and woods line the lap. You start from the back of a five-car grid; five
red lights come on and go out, and the race is on.

**Slipstream.** Close behind another car you push through less air: up to 42%
less drag a few lengths back, fading out by 50 m or once you pull out of its
wake. The dials say "Slipstream" while you are in one. The other drivers get
the same tow from you and from each other.

**Track limits.** The white lines are the edge of the track; the kerbs are
outside it. Put the whole car beyond a line and that lap's time is deleted.
The first three times are warnings; every time after adds a 5 s penalty to your
finishing time, and the results show it.

Every car is the one you chose, on the same physics, so the others can go
exactly as fast as you. They follow a racing line worked out from the track;
the level only sets how well they drive it:

| Level | Cornering grip used | Braking | Top speed | Off the line | Line |
|---|---|---|---|---|---|
| Easy | 60% | gentle | 80% of the car's | slow | wanders |
| Medium | 75% | firm | 93% | quick | a little loose |
| Hard | 90% | late | full | sharp | tidy |
| Insane | all of it | at the limit | full | instant | exact |

Choose the level in the garage. Esc pauses, C changes the camera, R puts you
back on the track, and Enter races again once you are home. Your best race time
is kept for each level and car. **Leave race mode** goes back to the open road.

## Controls

Driving needs a keyboard or a gamepad. On a touch screen you can watch the car
drive itself, or drive the patrol with your thumbs: slide the left pad to steer,
hold the pedals on the right, and tap the buttons for lights, spikes and roadblocks.

| Key | Action |
|---|---|
| W or Up | Accelerate |
| S or Down | Brake, then reverse |
| A, D or Left, Right | Steer |
| Space | Handbrake |
| Q, E | Shift down, up (manual gearbox) |
| C, or 1 to 7 | Camera: chase, wide chase, cockpit, bonnet, front splitter, wheel, cinematic |
| R | Put the car back on the road, and repair it unless the police are after you |
| Enter | Race a rival you have stopped beside; in race mode, restart from the grid |
| V | PIT assist: spin the car you are lined up on |
| P | Let the car drive itself (steer or use a pedal to take over) |
| M | Mute |
| H | Hide the dials |
| F | Full screen |
| O | Photo mode |
| Esc | Pull over: settings, radio and the garage |
| Mouse drag, wheel | Look around, zoom |

A gamepad in the browser's standard mapping works alongside the keys: left stick
to steer, triggers for the pedals, A handbrake, bumpers to shift (manual
gearbox), Y camera, X back onto the road, B to race a rival, Start for the pause sheet. In the menus
the d-pad or left stick moves and changes a choice, A presses and B goes back, so
the pad can choose a car and press Drive; sound then starts at the next key press
or click, because browsers only let those start it. A held driving key overrides
the pad.

The strip at the left shows the next 600 m of road with its lanes and traffic,
and the cockpit and bonnet views have a rear-view mirror. A yellow plate at the
top left warns of a sharp bend ahead, with its safe speed and distance, and turns
red once it is too late to brake for it.

Near misses, drifts, police escapes and race wins earn points, which unlock
paint colours, and there are achievements to collect. Speed traps stand about
every 4 km, and a rival waits about every 6 km for a 3 km sprint. Hits dent and
scratch the car but never change how it drives. To keep the car whole, press Esc
and set Damage to Off.

**Police.** Hit other cars hard, or drive at people on foot (they always jump
clear), three times within a minute and a chase starts. Two more such hits, one
hard hit on a police car, or a minute on the run raises the level, up to 5. Stay
350 m clear for 16 to 32 seconds, depending on the level, to escape. Crashes
while the car drives itself do not count.

| Level | Police cars | How many | Top speed | Also |
|---|---|---|---|---|
| 1 | Cruisers | 3 | 200 km/h | |
| 2 | Cruisers and SUVs | 4 | 240 km/h | they nudge you |
| 3 | Lotus Emira interceptors | 4 | 290 km/h | roadblocks |
| 4 | McLaren 765LT interceptors | 5 | 330 km/h | spike strips |
| 5 | Koenigsegg Jesko interceptors | 6 | 450 km/h | helicopter |

To bust you the police have to box you in: shut the way ahead, behind and on both
sides (a barrier or a stopped vehicle counts as a side) and hold you under 4 m/s
for 3 seconds. A
marker shows which sides are shut. Ram or reverse out. While they close in,
traffic you cannot see is cleared from that stretch.

**PIT.** Put a front corner into the rear quarter of a car going your way, both
above 40 km/h, and it spins. When you are lined up, a marker says `V: PIT`; press
V and the car steers in for you (brake or steer away to cancel). Each PIT counts
as one hit towards your wanted level. Trucks, buses, parked roadblock cars and
the race rival cannot be spun. There is no gamepad button for the assist.

The garage, on the start screen and in the pause sheet, chooses the car and its
paint (with each car's power, weight, top speed, 0-100 km/h time and model
credit), the time of day and weather, and the traffic. Paint colours past the
first open as points add up. Only the chosen car's
model is downloaded. The pause sheet also sets driving help, gearbox, units,
graphics and sound, and shows points, best figures and achievements. Choices,
points and records are saved in the browser; `?car=<id>` and
`?conditions=<id>` override them for one visit. A self-driving car that gets stuck is put
back on the road after a few seconds.

**Photo mode** (O, or the button in the pause sheet) freezes the world and frees
the camera, up to 40 m from the car: drag to look, W A S D to move, E and Q to
rise and sink, the wheel to zoom (14 to 135 mm), Z and X to tilt. Pick a filter,
press Save PNG (or Enter) for a picture at the screen's full resolution, and H to
hide the controls. On a gamepad the sticks move and look, the triggers sink and
rise, the bumpers tilt, the d-pad zooms and changes filter, A saves, Y hides the
controls and B goes back.

**The radio**, in the pause sheet, has three stations: Surf, Night drive and
Lounge. It is off on every visit, downloads a track only while it is on and the
sound is audible, and keeps playing while the pause sheet or photo mode is open.

## Layout

| Folder | Contents |
|---|---|
| `src/game` | Frame loop, fixed-step simulation, the feature interface |
| `src/car`, `src/camera` | Physics, drivetrain, car model, cameras |
| `src/traffic` | Traffic simulation, drawing and sound |
| `src/world` | Road, terrain, sea, sky, plants and landmarks |
| `src/challenges` | Points, achievements, speed traps and rival races |
| `src/render` | Post-processing and the resolution governor |
| `src/audio` | Unified AudioWorklet sound graph: hybrid engines, chassis, space, traffic, police, ambience and events |
| `src/photo`, `src/radio` | Photo mode and the car radio |
| `src/ui`, `index.html` | Dials and menus; see `DESIGN.md` |
| `public/assets` | Built assets, ready to serve |

## Asset pipeline

The built assets are in `public/assets`, so you only need these scripts to
rebuild them. Downloads are cached in `assets-raw/`, which is not part of the
build. Run them from the project root.

| Command | Makes | Needs Blender |
|---|---|---|
| `npm run assets` | Road, ground and bark textures, sky, shore rocks; downloads plant sources | No |
| `node scripts/assets/terrain.mjs` | Cliff rocks and ground textures | No |
| `node scripts/assets/landmarks.mjs` | Building and wall textures, road detail map | No |
| `node scripts/assets/vegetation.mjs` | Plant sources, fallen log and stump | No |
| `blender -b -P scripts/assets/render-foliage.py` | Plant cards (run after `vegetation.mjs`) | Yes |
| `node scripts/assets/pack-foliage.mjs` | Foliage atlas (run after the render) | No |
| `node scripts/assets/traffic.mjs` | Traffic vehicles, wheels, plates and shadows | Yes |
| `node scripts/assets/optimize-car.mjs <id>` | One player car, e.g. `gt3` | No |
| `node scripts/assets/radio.mjs` | Radio music (needs ffmpeg) | No |

`traffic.mjs` looks for Blender in `/opt/homebrew/bin` and `/Applications`; set
`BLENDER` to use another one. The player cars are not downloaded for you: get each
from Sketchfab (links below) and save it as `assets-raw/cars/<id>.glb`.
`scripts/dev` holds helpers for inspecting car models.

## Credits and licences

### Player cars

The 22 garage cars are from Sketchfab. Each was regrouped into moving parts, simplified and
recompressed by `scripts/assets/optimize-car.mjs` (`public/assets/models/cars/<id>.glb`),
and some were repainted or given a live dash display.

| Car | Model | Author | Licence |
|---|---|---|---|
| AMG GT3 | ["Mercedes-AMG GT3 Red Bull Racing"](https://sketchfab.com/3d-models/mercedes-amg-gt3-red-bull-racing-035f061cb6624effbc483d5f9b5ecaba) | VTX | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Aston Martin Vanquish | ["2025 Aston Martin Vanquish Volante"](https://sketchfab.com/3d-models/2025-aston-martin-vanquish-volante-70c5e0ed32534fd7a7e55e25de5bd1ff) | SIU Car Garage | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) |
| Lotus Emira | ["2022 Lotus Emira V6"](https://sketchfab.com/3d-models/2022-lotus-emira-v6-cea1fdedebca461dabba65d3df809d9e) | Ddiaz Design | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Porsche Taycan | ["Porshe Taycan"](https://sketchfab.com/3d-models/porshe-taycan-c6004141452e4d3ab048bf0fee52666d) | Mikhail Hamanovich | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| McLaren P1 | ["Mclaren P1 | www.vecarz.com"](https://sketchfab.com/3d-models/mclaren-p1-wwwvecarzcom-adae2edc721e4ce7b31c1d06a581e30a) | vecarz | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| McLaren 765LT | [McLaren 765LT (With Windows) V2](https://sketchfab.com/3d-models/mclaren-765lt-with-windows-v2-cc1876d0179b42aeb31e004c01a857da) | Sloftm_Carz | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| McLaren 720S Spider | [McLaren 720S Spider](https://sketchfab.com/3d-models/mclaren-720s-spider-e820cf40821940bcafebf24bec693d16) | Mpgs Studios | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Lamborghini Revuelto | [Revuelto 3.0™](https://sketchfab.com/3d-models/revuelto-30tm-669d08892c9048e0897b053ab3f8e251) | SDC PERFORMANCE™ | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| McLaren W1 | ["2025 McLaren W1"](https://sketchfab.com/3d-models/2025-mclaren-w1-519ee6f9089b4d548cd4384ef159f62e) | Ddiaz Design | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Rimac Nevera R | ["Rimac Nevera R 2025 | www.vecarz.com"](https://sketchfab.com/3d-models/rimac-nevera-r-2025-wwwvecarzcom-d408d2db07f7432c9e7538406298e712) | vecarz | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Koenigsegg One:1 | ["Koenigsegg One Pro"](https://sketchfab.com/3d-models/koenigsegg-one-pro-26d50f742f3241f5a36081d93205c764) | Allay Design | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Koenigsegg Jesko | ["2020 Koenigsegg Jesko"](https://sketchfab.com/3d-models/2020-koenigsegg-jesko-c657f51fb0db43e38fea172dfa385287) | Ddiaz Design | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Porsche 911 GT3 RS | ["Porsche GT3 RS"](https://sketchfab.com/3d-models/porsche-gt3-rs-e738eae819c34d19a31dd066c45e0f3d) | Black Snow | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Ferrari 296 GT3 | ["Ferrari 296 GT3"](https://sketchfab.com/3d-models/ferrari-296-gt3-e6760847bb2d4b579d43cf916f348526) | MattDoesBlender | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Toyota GR Supra GT300 | ["Toyota GR Supra GT GT300"](https://sketchfab.com/3d-models/toyota-gr-supra-gt-gt300-58efbe2b2e144d8e8edfcc0c64e55f88) | kadir kandemir | [Sketchfab Standard licence](https://sketchfab.com/licenses), **not Creative Commons** (see below) |
| Czinger 21C | ["2021 \| Czinger 21C"](https://sketchfab.com/3d-models/2021-czinger-21c-4bcb4442adda4bb192ad5e0c9fc84177) | kevin | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Aston Martin Valkyrie | ["Aston Martin Valkyrie"](https://sketchfab.com/3d-models/aston-martin-valkyrie-1ffd7998ae1f4b8ba5a74d8a74b598e2) | chiwei | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Porsche 918 Spyder | ["2014 - Porsche 918 Spyder (Rigged) \| Mid-Poly"](https://sketchfab.com/3d-models/2014-porsche-918-spyder-rigged-mid-poly-1d34d42ce58c48f49146346ff67e492d) | UniBlend | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Ferrari LaFerrari | ["Ferrari Laferrari \| www.vecarz.com"](https://sketchfab.com/3d-models/ferrari-laferrari-wwwvecarzcom-979f7085012e4d6399f38de3f9c39012) | vecarz | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Pagani Huayra | ["Pagani Huayra [Free]"](https://sketchfab.com/3d-models/pagani-huayra-free-c2d61a9f53a54a229547bb76e4b71e25) | Black Snow | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Red Bull RB19 | ["Oracle Red Bull F1 Car RB19 2023"](https://sketchfab.com/3d-models/oracle-red-bull-f1-car-rb19-2023-e4afe46f3aab4b23a418da06fc163821) | Redgrund | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| BMW M4 GT3 | ["BMW M4 GT3 \| www.vecarz.com"](https://sketchfab.com/3d-models/bmw-m4-gt3-wwwvecarzcom-f3f82f01759a473b8e5110a628582658) | vecarz | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Charger SRT Hellcat Pursuit (patrol) | ["DODGE CHARGER SRT (POLICE)"](https://sketchfab.com/3d-models/dodge-charger-srt-police-c6d52512e32d42abb89466ced4d56c1d) | temich | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) |

The GT3 RS, 296 GT3, Supra, 918, LaFerrari and Huayra credits are what each downloaded file records about itself;
whether the uploaders made the meshes or hold rights to them was not checked. The 296 GT3, Supra
and 918 downloads came in folders or files named after vecarz.com, a site that redistributes models, some
of which may be taken from commercial games. Node names in the Porsche file include
`CSR2_Badge`, which points to the game CSR Racing 2. The Supra's Sketchfab Standard licence allows use
inside a work but not passing the model on by itself, and a web game serves the model file to
every player; the project owner states that they have permission to publish this model.

Because several of these licences are non-commercial (NC) and some are share-alike
(SA), the project must stay **non-commercial**, the credits must stay with it, and the
adapted SA models are shared under the same licence. Remove or replace those cars
before any commercial use. The makers' names, badges and the sponsor marks on the GT3's
livery belong to their owners; the models' licences grant no rights to them.

### Traffic

| Source | Author | Licence | Used for |
|---|---|---|---|
| [Car Concept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept), glTF Sample Assets | Eric Chadwick, Darmstadt Graphics Group | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | The concept car |
| [Ferrari 458 model](https://github.com/mrdoob/three.js/blob/dev/examples/webgl_materials_car.html), three.js examples | vicent091036 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) ([three.js licence record](https://github.com/mrdoob/three.js/issues/23089)) | The coupe |

Both are reduced, repainted and given new plates. The sedan, hatchback, SUV,
pickup, van, camper, motorcycle and rider are modelled by the scripts in
`scripts/assets/traffic`.

### Poly Haven (CC0)

From [polyhaven.com](https://polyhaven.com), resized, simplified, recompressed
or rendered into cards:

- Sky: `kloppenheim_06_puresky`
- Road, ground and bark: `asphalt_02`, `aerial_grass_rock`, `gravelly_sand`, `pine_bark`
- Cliffs and shore: `marble_cliff_03`, `coast_sand_05`, `ganges_river_pebbles`, `coast_sand_rocks_02`,
  `coastal_cliff_02`, `namaqualand_cliff_02`, `rock_face_02`, `coast_rocks_05`,
  `coast_land_rocks_02`, `namaqualand_boulder_03`
- Buildings and walls: `weathered_plank_siding`, `roof_slates_02`, `stacked_stone_wall`,
  `white_plaster_rough_01`, `corrugated_iron_02`, `rough_wood`, `clay_roof_tiles_02`
- Plants and wood: `grass_medium_01`, `grass_medium_02`, `shrub_02`, `shrub_04`, `wild_rooibos_bush`,
  `fern_02`, `flower_ursinia`, `periwinkle_plant`, `pine_sapling_small`, `fir_sapling`, `searsia_lucida`,
  `crystalline_iceplant`, `flower_gazania`, `dead_tree_trunk_02`, `tree_stump_01`

Other plant cards (poppy, lupine, cypress, eucalyptus, seed heads and twigs) are
drawn by `scripts/assets/foliage-drawn.mjs`.

### Radio music

From Wikimedia Commons. Each licence was checked on the track's own page on
2026-11-28; every track is re-encoded to AAC and matched in loudness.

| Track and source page | Author | Licence | Station |
|---|---|---|---|
| [Surf Shimmy](https://commons.wikimedia.org/wiki/File:Surf_Shimmy_%28ISRC_USUAN1700018%29.mp3) | Kevin MacLeod | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Surf |
| [Sock Hop](https://commons.wikimedia.org/wiki/File:Sock_Hop_%28ISRC_USUAN1100495%29.mp3) | Kevin MacLeod | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Surf |
| [Driving to the Night](https://commons.wikimedia.org/wiki/File:Driving_to_the_Night_by_Frank_Schroeter.ogg) | Frank Schroeter | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Night drive |
| [Journey To The 80s](https://commons.wikimedia.org/wiki/File:Journey_To_The_80s_by_Frank_Schroeter.ogg) | Frank Schroeter | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Night drive |
| [Kool Kats](https://commons.wikimedia.org/wiki/File:Kool_Kats_%28ISRC_USUAN1100601%29.mp3) | Kevin MacLeod | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Lounge |
| [I Knew a Guy](https://commons.wikimedia.org/wiki/File:I_Knew_a_Guy_%28ISRC_USUAN1100199%29.mp3) | Kevin MacLeod | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Lounge |

Kevin MacLeod's tracks come from [incompetech.com](https://incompetech.com);
Frank Schroeter's from [filmmusic.io](https://filmmusic.io).

### Audio recordings

Source recordings for engine layers, impacts, sirens, weather, coast and UI
(`public/assets/audio/manifest.json`). Every file was trimmed, high-pass
filtered at 22 Hz, DC-removed, peak-normalised, faded (one-shots) or
correlation-aligned loop crossfaded (40 ms, or 150–250 ms for crickets/surf),
and re-encoded to 48 kHz AAC-LC (`scripts/assets/audio.mjs`).

| Sample IDs | Source | Author | Licence | Notes / changes |
|---|---|---|---|---|
| `patrol_wail`, `patrol_yelp`, `patrol_phaser` | Whelen [Wail](https://freesound.org/people/Jefflix/sounds/157867/), [Yelp](https://freesound.org/people/Jefflix/sounds/157866/) and [Piercer](https://freesound.org/people/Jefflix/sounds/157868/) | Jefflix | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Recorded directly at the siren box and looped for the player’s cruiser |
| `patrol_on_1`, `patrol_on_2` | [Dodge Durango SRT 392](https://commons.wikimedia.org/wiki/File:Dodge_Durango_-_engine_and_exhaust_sound_(YouTube_9rL59MNOHIg).opus) | DrivingTheNation (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Larger Hemi V8 standing in for the patrol sedan. Low-pass filtered at 540 Hz to reduce wind and tyre noise |
| `720s_on_1`, `720s_on_2` | [McLaren 720S with Novitec exhaust](https://commons.wikimedia.org/wiki/File:McLaren_720S_with_Novitec_exhaust_-_engine_and_exhaust_sound_(YouTube_XfgP-gX7KNg).opus) | Supercars67 (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | 720S V8 standing in for the Spider |
| `revuelto_on_1`, `revuelto_on_2` | [Lamborghini Aventador SVJ with Fi Exhaust](https://commons.wikimedia.org/wiki/File:Lamborghini_Aventador_SVJ_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_NCbywZoYDKE).opus) | FiExhaust (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | 6.5 L V12 standing in for the Revuelto |
| `vanquish_on_1`, `vanquish_off_1` | [Aston Martin DBS Superleggera engine and exhaust](https://commons.wikimedia.org/wiki/File:Aston_Martin_DBS_Superleggera_-_engine_and_exhaust_sound_(YouTube_UmWT8g7eE4o).opus) | QuickSilver Sound Architects (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, 40 ms loop crossfaded, 48 kHz AAC-LC |
| `gt3_on_1`, `start_v8` | [Mercedes-Benz AMG GT with Fi Exhaust](https://commons.wikimedia.org/wiki/File:Mercedes-Benz_AMG_GT_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_7gjJqa_xtV0).opus) | FiExhaust (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded / faded, 48 kHz AAC-LC |
| `765lt_on_1`, `765lt_off_1`, `shift_dct`, `backfire_1` | [McLaren 765LT with Fi Exhaust](https://commons.wikimedia.org/wiki/File:McLaren_765LT_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_oBSbWk46miI).opus) | FiExhaust (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | McLaren 720S w/ 765LT kit & Fi Exhaust; trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded / faded, 48 kHz AAC-LC |
| `backfire_2`, `backfire_3` | [Jaguar F-Pace with Fi Exhaust](https://commons.wikimedia.org/wiki/File:Jaguar_F-Pace_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_I1VO4DT94gg).opus) | FiExhaust (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `gt3rs_on_1` | [Porsche 911 GT3 (992) with Fi Exhaust](https://commons.wikimedia.org/wiki/File:Porsche_911_GT3_(992)_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_-ZK8A1PT-4k).opus) | CARSMANIA (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | GT3 (not RS) idle; trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `gt3rs_on_3` | [Porsche 911 GT3 RS](https://commons.wikimedia.org/wiki/File:Porsche_911_GT3_RS_-_engine_and_exhaust_sound_(YouTube_1t2wz1iLHJ4).opus) | Supercars67 (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `gt3rs_on_2` | [Porsche 911 GT3 RS](https://commons.wikimedia.org/wiki/File:Porsche_911_GT3_RS_-_engine_and_exhaust_sound_(YouTube_hpwTF8TXcaA).opus) | NEW CARS 2015 Official (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `f296_on_1` | [Ferrari 296 GTB with Novitec exhaust](https://commons.wikimedia.org/wiki/File:Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_(YouTube_wbhuP--sHwY).opus) | Culture Of Car Knowledge (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Road-going 296 GTB standing in for the 296 GT3; trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `f296_on_2` | [Ferrari 296 GTB with Novitec exhaust](https://commons.wikimedia.org/wiki/File:Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_(YouTube_7E_ruEcRw9s).opus) | Culture Of Car Knowledge (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Road-going 296 GTB standing in for the 296 GT3; trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `f296_on_3` | [Ferrari 296 GTB with Novitec exhaust](https://commons.wikimedia.org/wiki/File:Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_(YouTube_E68xSpza1Xg).opus) | Culture Of Car Knowledge (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Road-going 296 GTB standing in for the 296 GT3; trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `rb19_on_1` | [Maserati MC20 with Fi Exhaust](https://commons.wikimedia.org/wiki/File:Maserati_MC20_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_VFvpl_PCvc8).opus) | FiExhaust (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Road-going 90-degree V6 standing in for the RB19; trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `rb19_on_2` | [Ferrari 296 GTB with Novitec exhaust](https://commons.wikimedia.org/wiki/File:Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_(YouTube_E68xSpza1Xg).opus) | Culture Of Car Knowledge (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Road-going V6 standing in for the RB19; trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `m4gt3_on_1`, `m4gt3_on_2` | [BMW M4 Competition](https://commons.wikimedia.org/wiki/File:BMW_M4_Competition_-_engine_and_exhaust_sound_(YouTube_cURoZmhp53c).opus) | LA VLOGS (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Road-going BMW straight-six standing in for the M4 GT3; trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `m4gt3_on_3` | [BMW M3 Competition with Fi Exhaust](https://commons.wikimedia.org/wiki/File:BMW_M3_Competition_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_kUIorGHpeVg).opus) | FiExhaust (YouTube) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Road-going BMW straight-six standing in for the M4 GT3; trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `tyre_squeal` | [Car Tire Squeal Skid Loop](https://opengameart.org/content/car-tire-squeal-skid-loop) | audible-edge (Tom Haigh) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, 40 ms loop crossfaded, 48 kHz AAC-LC |
| `puddle_splash` | [40 CC0 water splash / slime SFX](https://opengameart.org/content/40-cc0-water-splash-slime-sfx) | rubberduck | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `wind_ext` | [Wind1](https://opengameart.org/content/wind1) | Luke.RUSTLTD | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | PureData wind; trimmed, HPF 22 Hz, DC-removed, peak-normalised, 40 ms loop crossfaded, 48 kHz AAC-LC |
| `crash_light` | [Crash Collision](https://opengameart.org/content/crash-collision) | qubodup | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `barrier_hit`, `crash_heavy_1` | [75 CC0 breaking / falling / hit SFX](https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx) | rubberduck | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `glass_shatter` | [Glass break](https://opengameart.org/content/glass-break) | Till Behrend | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `glass_crack` | [Glass breaking](https://commons.wikimedia.org/wiki/File:Glass_breaking_(Gravity_Sound).wav) | Gravity Sound | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `siren_wail`, `siren_yelp`, `siren_phaser` | [Whelen.ogg](https://commons.wikimedia.org/wiki/File:Whelen.ogg) | Heggyhomolit | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, 40 ms loop crossfaded, 48 kHz AAC-LC |
| `heli_rotor` | [Helicopter SFX](https://opengameart.org/content/helicopter-sfx) | WuxiaScrub | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, 40 ms loop crossfaded, 48 kHz AAC-LC |
| `horn_car` | [Car Horn](https://commons.wikimedia.org/wiki/File:Car_Horn.wav) | 15HPanska_Ruttner_Jan | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `horn_truck` | [Nathan Airchime K5LA](https://commons.wikimedia.org/wiki/File:Sound_of_American_Train_Horn_Nathan_Airchime_K5LA.ogg) | WeenyBeany | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Synthesised K5LA horn; trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `surf_bed` | [On a pebble beach](https://commons.wikimedia.org/wiki/File:On_a_pebble_beach.ogg) | earthcalling | [Public Domain](https://creativecommons.org/publicdomain/mark/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `wave_break_1`, `wave_break_2` | [Beach Ocean Waves](https://opengameart.org/content/beach-ocean-waves) | jasinski | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `gulls_1` | [Gull 1](https://commons.wikimedia.org/wiki/File:Gull_1.ogg) | avphillips | [Public Domain](https://creativecommons.org/publicdomain/mark/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `gulls_2` | [European Herring Gull](https://commons.wikimedia.org/wiki/File:XC707075_-_European_Herring_Gull_-_Larus_argentatus.mp3) | Sonothèque ADVL | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `rain_ext`, `rain_int` | [Rain loopable](https://opengameart.org/content/rain-loopable) | Ylmir | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, 40 ms loop crossfaded, 48 kHz AAC-LC |
| `thunder_1` | [Nosferatu thunderclap](https://commons.wikimedia.org/wiki/File:Nosferatu_thunderclap_-_Richard_Humphries.wav) | Richard Humphries | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `thunder_2` | [Thunder storm](https://commons.wikimedia.org/wiki/File:Rhumphries_-_rbh-thunder-storm.ogg) | RHumphries | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `foghorn` | [East Brother Island Lighthouse foghorn](https://commons.wikimedia.org/wiki/File:Original_foghorn_at_East_Brother_Island_Lighthouse.ogg) | Elwood P. Dowd | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `night_crickets` | [Crickets ambient noise](https://opengameart.org/content/crickets-ambient-noise-loopable) | Wolfgang_ | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, loop crossfaded, 48 kHz AAC-LC |
| `ui_click`, `ui_hover` | [UI sound effects](https://opengameart.org/content/ui-sound-effects-button-clicks-user-feedback-notifications) | Robin Lamb | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `paint_spray` | [Deodorant spray short](https://commons.wikimedia.org/wiki/File:Deodorant_spray_short.ogg) | ezwa | [Public Domain](https://creativecommons.org/publicdomain/mark/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |
| `photo_shutter` | [Camera](https://opengameart.org/content/camera) | themightyglider | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Trimmed, HPF 22 Hz, DC-removed, peak-normalised, faded, 48 kHz AAC-LC |

### Code and type

- [three.js](https://threejs.org), MIT
- [Barlow Semi Condensed](https://github.com/jpt/barlow) by Jeremy Tribby, SIL Open Font Licence 1.1,
  packaged by [Fontsource](https://fontsource.org)

## Licence

The code is under the [MIT licence](LICENSE). The MIT licence does not cover the
third-party models, music, recordings and fonts in `public/assets`: each keeps
the licence listed under [Credits and licences](#credits-and-licences), and some
of those forbid commercial use.
