# Coastline

A driving game that runs in the browser: an endless Pacific coast highway, ten
cars to choose from, five skies from golden hour to night, rain and fog, and
other traffic. Built with Vite, TypeScript
and three.js on WebGL 2. The road and terrain are generated as you drive, and
all sound is synthesised in the page.

This is a non-commercial fan project. It has no link to, and no endorsement
from, Mercedes-Benz, Mercedes-AMG, Red Bull, Aston Martin, Lotus, Porsche,
McLaren, Rimac, Koenigsegg or Ferrari.

## Run it

You need Node 22.12 or newer and a browser with WebGL 2.

```sh
npm install
npm run dev          # http://localhost:5273
```

Production build:

```sh
npm run build        # type check, then bundle into dist/
npm run preview      # http://localhost:5274
```

Deploy to <https://coastline.n3el.dev> (Cloudflare static assets, needs a
`wrangler login`). It uploads whatever is in the working folder:

```sh
npm run deploy
```

Checks:

```sh
npm test
npm run coverage
```

Add `?mute` to the address to start silent without changing the saved volume,
and `?stats` for frame rate, render scale, draw calls, triangles and distance.

## Controls

Driving needs a keyboard or a gamepad. On a touch screen you can watch the car
drive itself.

| Key | Action |
|---|---|
| W or Up | Accelerate |
| S or Down | Brake, then reverse |
| A, D or Left, Right | Steer |
| Space | Handbrake |
| Q, E | Shift down, up (manual gearbox) |
| C, or 1 to 7 | Camera: chase, wide chase, cockpit, bonnet, front splitter, wheel, cinematic |
| R | Put the car back on the road, and repair it unless the police are after you |
| Enter | Race a rival you have stopped beside |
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
scratch the car but never change how it drives.

**Police.** Hit other cars hard, or drive at people on foot (they always jump
clear), three times within a minute and a chase starts. Two more such hits, or
one hard hit on a police car, raise the level, up to 5: one pursuit car per
level, roadblocks from level 3, spike strips from 4 and a helicopter at 5. Stay
350 m clear for 16 to 32 seconds, depending on the level, to escape. Stop with
police alongside for 3 seconds and you are busted. Crashes while the car drives
itself do not count.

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
| `src/audio` | Synthesised engine, tyres, wind, sea and traffic |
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

All ten are from Sketchfab. Each was regrouped into moving parts, simplified and
recompressed by `scripts/assets/optimize-car.mjs` (`public/assets/models/cars/<id>.glb`),
and some were repainted or given a live dash display.

| Car | Model | Author | Licence |
|---|---|---|---|
| AMG GT3 | ["Mercedes-AMG GT3 Red Bull Racing"](https://sketchfab.com/3d-models/mercedes-amg-gt3-red-bull-racing-035f061cb6624effbc483d5f9b5ecaba) | VTX | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Aston Martin Vanquish | ["2025 Aston Martin Vanquish Volante"](https://sketchfab.com/3d-models/2025-aston-martin-vanquish-volante-70c5e0ed32534fd7a7e55e25de5bd1ff) | SIU Car Garage | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) |
| Lotus Emira | ["2022 Lotus Emira V6"](https://sketchfab.com/3d-models/2022-lotus-emira-v6-cea1fdedebca461dabba65d3df809d9e) | Ddiaz Design | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Porsche Taycan | ["Porshe Taycan"](https://sketchfab.com/3d-models/porshe-taycan-c6004141452e4d3ab048bf0fee52666d) | Mikhail Hamanovich | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| McLaren P1 | ["Mclaren P1 | www.vecarz.com"](https://sketchfab.com/3d-models/mclaren-p1-wwwvecarzcom-adae2edc721e4ce7b31c1d06a581e30a) | vecarz | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| McLaren 765LT | ["2022 McLaren 765LT"](https://sketchfab.com/3d-models/2022-mclaren-765lt-7c1940823fe94e05b7ced7de8ff9fe48) | Ddiaz Design | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| McLaren W1 | ["2025 McLaren W1"](https://sketchfab.com/3d-models/2025-mclaren-w1-519ee6f9089b4d548cd4384ef159f62e) | Ddiaz Design | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Rimac Nevera R | ["Rimac Nevera R 2025 | www.vecarz.com"](https://sketchfab.com/3d-models/rimac-nevera-r-2025-wwwvecarzcom-d408d2db07f7432c9e7538406298e712) | vecarz | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| Koenigsegg One:1 | ["Koenigsegg One Pro"](https://sketchfab.com/3d-models/koenigsegg-one-pro-26d50f742f3241f5a36081d93205c764) | Allay Design | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Koenigsegg Jesko | ["2020 Koenigsegg Jesko"](https://sketchfab.com/3d-models/2020-koenigsegg-jesko-c657f51fb0db43e38fea172dfa385287) | Ddiaz Design | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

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

### Code and type

- [three.js](https://threejs.org), MIT
- [Barlow Semi Condensed](https://github.com/jpt/barlow) by Jeremy Tribby, SIL Open Font Licence 1.1,
  packaged by [Fontsource](https://fontsource.org)
