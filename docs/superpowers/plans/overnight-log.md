# Overnight expansion: what was skipped, cut or left open

Run of 2026-11-28. Plan: `2026-11-27-overnight-expansion.md`. Work is on the
local branch `overnight`; there is no git remote. At the owner's request the site
was deployed at 10:55 from commit `3d7f138`, which has the **old sound**
(Cloudflare version `7c946772`). The new sound was merged afterwards and
deployed at 11:26 from commit `6a43481` (version `feb43221`). Earlier versions:
`7c946772` (new game, old sound), `fe1545ee` (single-car build). The Damage
on/off setting was deployed later the same day from commit `0744c7e` (version
`08192729`). The braking fix (no tail slide with help on) followed from commit
`a3e8b24` (version `5974644b`). Then even turning across cars and closer
cockpit views from commit `720bbf0` (version `b6835e0d`). The Porsche 911 GT3 RS,
Ferrari 296 GT3 and Toyota GR Supra GT300 went live from commit `0795167`
(version `edfa4b23`); the owner states they have permission for the Supra model.
Cabin shading and the Porsche and Supra dash screen fixes went live on 2026-11-29
from commit `7851a31` (version `a72c77d6`).
Play with friends went live on 2026-11-29 from commit `cd29853` (version
`738307e4`). It added the relay Worker and its Durable Object, so older builds
can no longer be restored with `wrangler rollback`: deploy a fix instead.
Health, wrecks, visible damage and smoother friend cars followed the same day
from commit `4aee029` (version `723f15e2`).
Wanted levels with faster police, boxing in and the PIT assist went live on
2026-11-29 from commit `0823722` (version `dd15bab2`).

## Skipped to finish sooner (owner asked on 2026-11-28)

| Item | What it would have done |
|---|---|
| Sound lab (S7) | A `?lab=sound` page and fresh preview files for auditioning each sound. The files in `docs/audio-previews` predate the loudness fixes |
| Gemini blind listening review (S8) | Gemini naming and judging clips it was not told about |
| Play critics (part of Task 26) | Separate passes on driving feel, visuals and menus |
| 30-minute soak | A 5-minute soak ran instead |

## Not verified

- Nobody has played the new build or listened to the new sound.
- Gamepad support has not been tried with a real gamepad.
- Safari, Firefox and any Mac other than the M5 Max are untested.
- Road streaming at 133 m/s: the coast's bends never allow that speed, so the
  fastest measured run is 79 m/s.
- `scripts/audio/bench.mjs` was not run in the performance pass.

## Performance

p99.9 frame time was 10.4 ms (target 11) in every measured scenario, at
1440x900, 2592x1620 render. Open:

- One fog cockpit reading of 16.6 ms (2 frames of 1,800) did not come back in
  three reruns.
- JS heap is about 940 MB from the start. It stays flat; the holder is unknown.
- Swapping cars in the garage will likely drop a frame or two (slow sRGB texture
  upload in Chrome). Not measured.
- About 12 shaders compile in the first seconds after Watch (one 21 ms frame).
- `grass_diff.webp` downloads twice (0.76 MB extra).
- Police models (2.6 MB) now load 2 s after the start screen appears.

## Known rough edges

- Menu car name stayed "Mercedes-AMG GT3" while a test script switched cars,
  although the saved car changed.
- Traffic rarely uses the outer lane (about 7%); the semi swings 0.7 m in tight
  bends; white vans glare at night.
- Traffic does not pull over for sirens. Police cannot push a rival. The police
  SUV is 66,700 triangles (the plan said 60,000).
- Three-lane road is about 6% of the distance.
- Some car bodies are drawn 13-15 cm ahead of their collision box; the 765LT and
  W1 instrument clusters are dark and the 765LT brake lamps weak.
- Nose-first barrier contact overlaps by about 0.22 m.
- Cockpits are dim in some cars.
- Photo mode's camera passes through objects.

## Sound

Written entirely by Gemini 4 Neon High. Gemini ran out of quota three times.
Engine recordings exist only for the GT3 (recorded from a road AMG GT), the
Vanquish (recorded from a DBS) and the 765LT (a 720S with the 765LT exhaust).
By Gemini's own account these still sound synthetic: high revs on the Vanquish,
P1 and W1, the electric cars' rising whine, town ambience, traffic horns and
engines, gravel and wipers.

Open after the switch-over review:

- Click-step tests compare against the steady engine tone instead of the old
  fixed 0.05 limit. Gemini measured steady steps of 0.05 to 0.15 at full
  throttle and says the old limit would cost 6 to 10 dB of loudness.
- Menu sounds made while paused are dropped, so the pause sheet is silent.
- No handling for Safari's "interrupted" audio state (read from code, untested).

## Licences to settle

| Item | Concern |
|---|---|
| Lotus Emira model | Its listing says it is based on a Need for Speed model |
| 765LT, W1, P1, Nevera R, Jesko models | Possibly taken from games or third parties |
| 10 sound clips (`vanquish_on_1`, `vanquish_off_1`, `gt3_on_1`, `765lt_on_1`, `765lt_off_1`, `start_v8`, `shift_dct`, `backfire_1` to `3`) | From 4 Wikimedia Commons files whose licence review is pending; the source YouTube pages show CC BY |

Several car licences are non-commercial and share-alike, so the project must stay
non-commercial (see README).
