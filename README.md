# Coastline

A driving game that runs in the browser: an endless Pacific coast highway at
golden hour, a Mercedes-AMG GT3 and other traffic. Built with Vite, TypeScript
and three.js on WebGL 2. The road and terrain are generated as you drive, and
all sound is synthesised in the page.

This is a non-commercial fan project. It has no link to, and no endorsement
from, Mercedes-Benz, Mercedes-AMG, Red Bull or Ferrari.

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

Driving needs a keyboard. On a touch screen you can watch the car drive itself.

| Key | Action |
|---|---|
| W or Up | Accelerate |
| S or Down | Brake, then reverse |
| A, D or Left, Right | Steer |
| Space | Handbrake |
| Q, E | Shift down, up (manual gearbox) |
| C, or 1 to 7 | Camera: chase, wide chase, cockpit, bonnet, front splitter, wheel, cinematic |
| R | Put the car back on the road |
| P | Let the car drive itself (steer or use a pedal to take over) |
| M | Mute |
| H | Hide the dials |
| F | Full screen |
| Esc | Pause and settings |
| Mouse drag, wheel | Look around, zoom |

The pause sheet sets driving help, gearbox, traffic, units, graphics and sound.
Settings are saved in the browser. A self-driving car that gets stuck is put
back on the road after a few seconds.

## Layout

| Folder | Contents |
|---|---|
| `src/game` | Frame loop, fixed-step simulation, the feature interface |
| `src/car`, `src/camera` | Physics, drivetrain, car model, cameras |
| `src/traffic` | Traffic simulation, drawing and sound |
| `src/world` | Road, terrain, sea, sky, plants and landmarks |
| `src/render` | Post-processing and the resolution governor |
| `src/audio` | Synthesised engine, tyres, wind, sea and traffic |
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
| `node scripts/assets/optimize-car.mjs assets-raw/car/amg-gt3.glb` | The player's car | No |

`traffic.mjs` looks for Blender in `/opt/homebrew/bin` and `/Applications`; set
`BLENDER` to use another one. The player's car is not downloaded for you: get it
from Sketchfab (link below) and save it as `assets-raw/car/amg-gt3.glb`.
`scripts/dev` holds two helpers for inspecting car models.

## Credits and licences

### Player car

["Mercedes-AMG GT3 Red Bull Racing"](https://sketchfab.com/3d-models/mercedes-amg-gt3-red-bull-racing-035f061cb6624effbc483d5f9b5ecaba)
by VTX on Sketchfab, licensed
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
Changes: regrouped into moving parts, simplified and recompressed
(`public/assets/models/car.glb`).

Because of this licence the project must stay **non-commercial**, the credit must
stay with it, and the adapted model is shared under the same licence. Remove or
replace the car before any commercial use. Mercedes-Benz, AMG, Red Bull and the
sponsor marks on the livery belong to their owners; the model's licence grants no
rights to them.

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

### Code and type

- [three.js](https://threejs.org), MIT
- [Barlow Semi Condensed](https://github.com/jpt/barlow) by Jeremy Tribby, SIL Open Font Licence 1.1,
  packaged by [Fontsource](https://fontsource.org)
