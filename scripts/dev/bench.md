# Frame-time benchmark

Measured 2026-11-28 on the M5 Max (built-in 120 Hz XDR display), Chrome 158, by Task 26.

## Method (repeat with `scripts/dev/perf/`)

- Build: a production bundle (minified, Rolldown) built with `scripts/dev/perf/bench.config.mjs`
  and `NODE_ENV=development`, so the DEV-only console hooks (`window.coastline`, `coastlinePolice`)
  stay in; the only other change is that synchronous shader-error checks stay off, as in production.
  `BENCH_ROOT=<tree> BENCH_OUT=<out> vite build --config scripts/dev/perf/bench.config.mjs`.
  Baseline: `git archive 8d3c967`, `node_modules` symlinked, built the same way.
- Served by a static server on port 5300; Chrome headed (real window on the display, so vsync and
  GPU timing are real), own profile, `--remote-debugging-port=9350
  --disable-background-timer-throttling --disable-renderer-backgrounding
  --disable-backgrounding-occluded-windows --enable-precise-memory-info`, window sized so the
  viewport is exactly 1440x900 (render 2592x1620, scale 1.00). Every page `?mute&stats`.
- `node run.mjs plan-cur.json out.json`: per scenario load the page, click "Watch it drive itself",
  optional jump (`simulation.reset(s)`) and level 5 chase (`coastlinePolice.wanted(5)`, re-asserted
  every 250 ms), wait 6 s, then for each camera wait 3 s and record **15 s of rAF frame intervals**
  (about 1,800 frames): p50, p99, p99.9, max, frames over 11 ms. Draw calls and triangles are
  `renderer.info` for the last frame. "Serial" is `coastline.bench` (1,000 frames rendered back to
  back with a `readPixels` wait after each: CPU plus GPU without overlap, so it reads above 8.3 ms
  even where the live game holds 120 fps; use it only to compare).
- Self-drive is deterministic, so every condition passes the same places at the same time
  (chase s=327, far 866, cockpit 1415, hood 1956, bumper 2472, wheel 2851, cinema 3086; the first
  town is at s 1705-2052). Default car GT3, light traffic, quality auto.
- `hitch.mjs` reports, for each slow frame, new programs, textures and per-feature time;
  `profile.mjs` takes a CPU profile of the window (use an unminified build, `MINIFY=0`).

## Baseline 8d3c967 (golden only, no conditions, cars or police then)

| scenario | view | s | p50 | p99 | p99.9 | max | >11ms | calls | Mtris | scale | serial p50 | serial p99.9 | police | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| golden | chase | -1 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 354 | 1.85 | 1.00 | 10.2 |  |  | 0 |
| golden | far | -1 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 364 | 1.99 | 1.00 | 9.6 |  |  | 0 |
| golden | cockpit | -1 | 8.3 | 10.3 | 10.4 | 10.5 | 0 | 348 | 1.85 | 1.00 | 10.1 |  |  | 0 |
| golden | hood | -1 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 311 | 1.62 | 1.00 | 9.6 |  |  | 0 |
| golden | bumper | -1 | 8.3 | 10.4 | 10.4 | 10.4 | 0 | 299 | 1.57 | 1.00 | 9.6 |  |  | 0 |
| golden | wheel | -1 | 8.3 | 10.4 | 10.4 | 10.4 | 0 | 337 | 1.93 | 1.00 | 9.2 |  |  | 0 |
| golden | cinema | -1 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 338 | 1.81 | 1.00 | 9.6 |  |  | 0 |
| busy traffic | chase | -1 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 353 | 1.96 | 1.00 | 10.1 |  |  | 0 |
| busy traffic | cockpit | -1 | 8.3 | 10.4 | 10.4 | 10.4 | 0 | 357 | 2.04 | 1.00 | 9.6 |  |  | 0 |
| wide road | chase | -1 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 351 | 1.76 | 1.00 | 9.6 |  |  | 0 |
| wide road | cockpit | -1 | 8.3 | 10.4 | 10.4 | 10.4 | 0 | 335 | 1.78 | 1.00 | 9.5 |  |  | 0 |
| town | chase | -1 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 353 | 1.81 | 1.00 | 10.1 |  |  | 0 |
| town | cinema | -1 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 352 | 1.99 | 1.00 | 9.7 |  |  | 0 |
| tunnel | chase | -1 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 357 | 1.91 | 1.00 | 9.8 |  |  | 0 |
| tunnel | cockpit | -1 | 8.3 | 10.4 | 10.4 | 10.4 | 0 | 336 | 1.78 | 1.00 | 9.4 |  |  | 0 |

## Overnight head 71e2d86 before fixes

Failing rows only (p99.9 over 11 ms); 19 of 57 rows failed, all from 33-50 ms single frames.

| scenario | view | s | p50 | p99 | p99.9 | max | >11ms | calls | Mtris | scale | serial p50 | serial p99.9 | police | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| golden | far | 866 | 8.3 | 10.3 | 41.6 | 41.7 | 2 | 365 | 2.13 | 1.00 | 10 | 57.1 |  | 0 |
| golden | hood | 1956 | 8.3 | 10.3 | 33.4 | 41.7 | 3 | 440 | 2.21 | 1.00 | 9.4 | 44.8 |  | 0 |
| dusk | far | 867 | 8.3 | 10.3 | 40.4 | 41.8 | 4 | 366 | 2.13 | 1.00 | 10.5 | 58.7 |  | 0 |
| dusk | hood | 1957 | 8.3 | 10.4 | 41.7 | 42.5 | 3 | 443 | 2.22 | 1.00 | 9.8 | 50.5 |  | 0 |
| night | far | 866 | 8.3 | 10.3 | 39.6 | 41.7 | 2 | 365 | 2.13 | 1.00 | 11 | 57.8 |  | 0 |
| night | hood | 1956 | 8.3 | 10.3 | 41.6 | 41.8 | 2 | 330 | 1.62 | 1.00 | 10.3 | 46.5 |  | 0 |
| rain | far | 848 | 8.3 | 10.3 | 40.8 | 41.5 | 2 | 364 | 2.19 | 1.00 | 10.2 | 59 |  | 0 |
| rain | cockpit | 1396 | 8.3 | 10.3 | 16.5 | 17.8 | 2 | 347 | 1.88 | 1.00 | 10.2 | 19.9 |  | 0 |
| rain | hood | 1938 | 8.3 | 10.3 | 41.3 | 41.8 | 2 | 451 | 2.28 | 1.00 | 10.1 | 54 |  | 0 |
| fog | far | 863 | 8.3 | 10.3 | 41.2 | 41.6 | 2 | 354 | 2.11 | 1.00 | 10.5 | 59.8 |  | 0 |
| fog | hood | 1953 | 8.3 | 10.3 | 41.6 | 42.7 | 2 | 330 | 1.62 | 1.00 | 10.3 | 56.5 |  | 0 |
| car one1 | cockpit | 881 | 8.3 | 10.3 | 32.7 | 32.9 | 4 | 343 | 2.18 | 1.00 | 10.3 | 57.2 |  | 0 |
| car w1 | cockpit | 879 | 8.3 | 10.3 | 40 | 43.5 | 2 | 357 | 2.17 | 1.00 | 10.1 | 56.6 |  | 0 |
| car jesko | cockpit | 884 | 8.3 | 10.3 | 49.8 | 50 | 2 | 354 | 1.74 | 1.00 | 10.2 | 55.7 |  | 0 |
| busy traffic | cockpit | 866 | 8.3 | 10.4 | 40.9 | 41.1 | 2 | 362 | 2.28 | 1.00 | 9.7 | 56.3 |  | 0 |
| town | cinema | 2228 | 8.3 | 10.3 | 16.6 | 33.6 | 2 | 323 | 1.59 | 1.00 | 9.9 | 53.8 |  | 0 |
| tunnel | cockpit | 11308 | 8.3 | 10.3 | 33.3 | 33.3 | 3 | 348 | 1.97 | 1.00 | 9.5 | 48.8 |  | 0 |
| L5 chase golden | far | 833 | 8.3 | 10.3 | 33.6 | 41.6 | 3 | 376 | 2.11 | 1.00 | 12.7 | 55 | L?-0 0u | 0 |
| L5 chase night | cockpit | 833 | 8.3 | 10.3 | 41.7 | 41.9 | 2 | 462 | 2.66 | 1.00 | 8.9 | 56.2 | L?-0 0u | 0 |

Cause: the towns were modelled on the main thread in `buildChunk`, 30-45 ms per town chunk, three
times per chunk (far model ahead, near model at 7 chunks, far again behind). Fixed in 358e897.

## After the town fix (358e897), full matrix

| scenario | view | s | p50 | p99 | p99.9 | max | >11ms | calls | Mtris | scale | serial p50 | serial p99.9 | police | errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| golden | chase | 327 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 369 | 1.88 | 1.00 | 10.1 | 16.7 |  | 0 |
| golden | far | 866 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 365 | 2.13 | 1.00 | 10.7 | 17.4 |  | 0 |
| golden | cockpit | 1415 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 342 | 1.87 | 1.00 | 10.3 | 20 |  | 0 |
| golden | hood | 1956 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 440 | 2.21 | 1.00 | 9.5 | 18.2 |  | 0 |
| golden | bumper | 2473 | 8.3 | 10.3 | 10.4 | 25 | 1 | 297 | 1.45 | 1.00 | 10.5 | 17 |  | 0 |
| golden | wheel | 2851 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 364 | 1.92 | 1.00 | 10.7 | 16.6 |  | 0 |
| golden | cinema | 3086 | 8.3 | 10.4 | 10.4 | 10.4 | 0 | 353 | 1.78 | 1.00 | 9.7 | 18.4 |  | 0 |
| dusk | chase | 326 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 368 | 1.88 | 1.00 | 10.8 | 18.9 |  | 0 |
| dusk | far | 866 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 365 | 2.13 | 1.00 | 10.8 | 18.4 |  | 0 |
| dusk | cockpit | 1414 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 342 | 1.87 | 1.00 | 10.5 | 18.5 |  | 0 |
| dusk | hood | 1956 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 443 | 2.22 | 1.00 | 10.5 | 19.3 |  | 0 |
| dusk | bumper | 2472 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 300 | 1.45 | 1.00 | 10.8 | 16.2 |  | 0 |
| dusk | wheel | 2851 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 364 | 1.91 | 1.00 | 10.6 | 17.6 |  | 0 |
| dusk | cinema | 3086 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 353 | 1.78 | 1.00 | 10.4 | 18.7 |  | 0 |
| night | chase | 326 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 368 | 1.88 | 1.00 | 10.3 | 17.3 |  | 0 |
| night | far | 866 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 365 | 2.13 | 1.00 | 10.8 | 17.6 |  | 0 |
| night | cockpit | 1415 | 8.3 | 10.4 | 10.4 | 16.6 | 1 | 342 | 1.87 | 1.00 | 10.7 | 18 |  | 0 |
| night | hood | 1956 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 443 | 2.22 | 1.00 | 10.1 | 18.6 |  | 0 |
| night | bumper | 2472 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 300 | 1.45 | 1.00 | 10.6 | 16.4 |  | 0 |
| night | wheel | 2851 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 364 | 1.92 | 1.00 | 10.6 | 16.9 |  | 0 |
| night | cinema | 3086 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 353 | 1.78 | 1.00 | 9.4 | 17.4 |  | 0 |
| rain | chase | 311 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 376 | 1.95 | 1.00 | 10.3 | 17.9 |  | 0 |
| rain | far | 848 | 8.3 | 10.2 | 10.4 | 10.4 | 0 | 364 | 2.19 | 1.00 | 10.6 | 17.6 |  | 0 |
| rain | cockpit | 1396 | 8.3 | 10.3 | 10.4 | 17.7 | 1 | 347 | 1.88 | 1.00 | 10.4 | 17.1 |  | 0 |
| rain | hood | 1938 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 337 | 1.67 | 1.00 | 10.3 | 18.3 |  | 0 |
| rain | bumper | 2468 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 325 | 1.65 | 1.00 | 10.7 | 16.1 |  | 0 |
| rain | wheel | 2835 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 365 | 1.90 | 1.00 | 10.1 | 17.9 |  | 0 |
| rain | cinema | 3077 | 8.3 | 10.2 | 10.4 | 10.4 | 0 | 356 | 1.80 | 1.00 | 10.3 | 19.2 |  | 0 |
| fog | chase | 324 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 369 | 1.90 | 1.00 | 10.2 | 16.6 |  | 0 |
| fog | far | 863 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 355 | 2.12 | 1.00 | 10.8 | 21.6 |  | 0 |
| fog | cockpit | 1412 | 8.3 | 10.4 | 16.6 | 16.8 | 2 | 341 | 1.86 | 1.00 | 10.6 | 21 |  | 0 |
| fog | hood | 1953 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 443 | 2.21 | 1.00 | 10.3 | 18.5 |  | 0 |
| fog | bumper | 2472 | 8.3 | 10.4 | 10.4 | 10.4 | 0 | 310 | 1.48 | 1.00 | 10.4 | 15.9 |  | 0 |
| fog | wheel | 2850 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 364 | 1.92 | 1.00 | 10.6 | 20.9 |  | 0 |
| fog | cinema | 3086 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 353 | 1.78 | 1.00 | 9.9 | 17.5 |  | 0 |
| car one1 | chase | 335 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 360 | 1.95 | 1.00 | 9.9 | 17.2 |  | 0 |
| car one1 | cockpit | 879 | 8.3 | 10.3 | 10.4 | 10.5 | 0 | 440 | 2.75 | 1.00 | 10.3 | 17.3 |  | 0 |
| car w1 | chase | 336 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 375 | 1.91 | 1.00 | 10.3 | 19.5 |  | 0 |
| car w1 | cockpit | 880 | 8.3 | 10.4 | 10.4 | 10.4 | 0 | 356 | 2.16 | 1.00 | 10.4 | 18.3 |  | 0 |
| car jesko | chase | 338 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 361 | 1.45 | 1.00 | 10.5 | 16.2 |  | 0 |
| car jesko | cockpit | 883 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 354 | 1.74 | 1.00 | 9.6 | 17.1 |  | 0 |
| busy traffic | chase | 327 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 371 | 1.95 | 1.00 | 10.4 | 18 |  | 0 |
| busy traffic | cockpit | 866 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 470 | 2.91 | 1.00 | 10.3 | 18.5 |  | 0 |
| wide road | chase | 4310 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 371 | 1.58 | 1.00 | 10.4 | 20.4 |  | 0 |
| wide road | cockpit | 4799 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 327 | 1.47 | 1.00 | 10 | 16.8 |  | 0 |
| town | chase | 1753 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 389 | 1.90 | 1.00 | 10.5 | 16.8 |  | 0 |
| town | cinema | 2228 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 323 | 1.59 | 1.00 | 9.9 | 15.7 |  | 0 |
| tunnel | chase | 10891 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 379 | 2.10 | 1.00 | 10.8 | 18.1 |  | 0 |
| tunnel | cockpit | 11308 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 348 | 1.97 | 1.00 | 10.4 | 18.3 |  | 0 |
| L5 chase golden | chase | 627 | 8.3 | 10.1 | 10.3 | 10.3 | 0 | 585 | 2.75 | 1.00 | 13.1 | 19.5 | L5-5 8u+heli | 0 |
| L5 chase golden | far | 833 | 8.3 | 10.2 | 10.4 | 10.4 | 0 | 431 | 2.31 | 1.00 | 12.9 | 20.3 | L0-5 7u+heli | 0 |
| L5 chase golden | cockpit | 1229 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 677 | 3.51 | 1.00 | 12.5 | 18.8 | L5-5 7u+heli | 0 |
| L5 chase golden | cinema | 1485 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 204 | 1.56 | 1.00 | 11.5 | 18.2 | L0-5 9u+heli | 0 |
| L5 chase night | chase | 627 | 8.3 | 10.2 | 10.3 | 10.4 | 0 | 585 | 2.75 | 1.00 | 12.5 | 19.1 | L5-5 8u+heli | 0 |
| L5 chase night | cockpit | 833 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 605 | 3.15 | 1.00 | 11.6 | 19 | L0-5 8u+heli | 0 |
| L5 chase rain busy | chase | 514 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 442 | 2.18 | 0.99 | 13.3 | 19.6 | L0-5 7u+heli | 0 |
| L5 chase rain busy | wheel | 772 | 8.3 | 10.3 | 10.4 | 10.4 | 0 | 536 | 2.69 | 0.99 | 12.2 | 18.6 | L5-5 8u+heli | 0 |

The level 5 rows were measured with the chase already running; starting a chase still dropped
280 ms over two frames at that commit (shaders compiled for the wrong target, sRGB texture
uploads of up to 38 ms each). Fixed in eeccff5: measured afterwards with `hitch.mjs`
(rain, busy traffic, wanted 5 two seconds in, 40 s): 0 frames over 12 ms, scale held at 1.00.
