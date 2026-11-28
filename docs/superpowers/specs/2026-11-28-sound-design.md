Designed by Gemini 4 Neon (High) on 2026-11-28, revised once after review. The
text from "Coastline Audio Redesign" down is Gemini's. The review notes below
override it where they differ.

## Review notes

1. Unbuilt features never block sound work. Where a plan task listed as a
   dependency (11, 13, 14, 18, 25) is missing, its inputs take defaults, and
   the feature calls the audio system when it lands. S6 needs only S1 to S5 and
   plan Tasks 2, 3B and 4.
2. Offline tests and previews decode `.m4a` with `ffmpeg` (installed). S3 keeps
   the untouched source recordings in `assets-raw/audio/`.
3. Browser checks run muted, so dev builds accept `?mute&samples`, which loads
   and decodes recordings with the output silent.
4. File line numbers cited in the diagnosis were spot-checked, not all.

---

# Coastline Audio Redesign — Technical Design Document

> Replaces Tasks 15–17 of [2026-11-27-overnight-expansion.md](../plans/2026-11-27-overnight-expansion.md) and the current `src/audio/` synthesiser. Zero new runtime dependencies. All files `< 800` lines. Disk budget `≤ 30 MB` across all audio files (single file `< 25 MiB`); active decoded worklet PCM `≤ 48 MB` (`≤ 32 MB` shared bank + `≤ 16 MB` active car engine pack). Nothing audio loads before the Drive click, and engine recordings load only for the chosen car. No URLs were verified or invented in this design document.

---

## 1. Diagnosis: What Makes the Current Sound Unrealistic

1. **Single hard-coded engine with static timbre** ([engineDsp.ts](../../../src/audio/engineDsp.ts#L8-L9), [L60-L70](../../../src/audio/engineDsp.ts#L60-L70), [L175-L189](../../../src/audio/engineDsp.ts#L175-L189)): Only one 6.2 L cross-plane V8 exists. Two fixed pipes (`86`/`97 Hz`), three static bandpasses, and a raw 3-sine `howl` leave off-throttle coasting sounding identical to acceleration, just quieter. `Math.tanh` runs at 1x sample rate (aliasing at high RPM); filter coefficients step per 128-sample block (`L115-L117`), causing zipper noise. No turbo, supercharger, hybrid/EV motors, or valvetrain exist.
2. **Filtered-noise tyres, impacts, and synth gulls** ([ambientDsp.ts](../../../src/audio/ambientDsp.ts#L58-L71), [L126-L149](../../../src/audio/ambientDsp.ts#L126-L149); [coastDsp.ts](../../../src/audio/coastDsp.ts#L62-L66)): Squeal is white noise through 3 static-Q bandpasses (whistling, no rubber scrub); road roar is lowpassed brown noise (no asphalt grain or bridge joints); impacts are a `58 Hz` sine plus two `Q=30/40` rings (kick drum hitting a bell); gulls are a 3-sine sweep.
3. **Buzzy traffic, wind-chime glass, and broken Doppler** ([trafficDsp.ts](../../../src/audio/trafficDsp.ts#L122-L135), [L212-L219](../../../src/audio/trafficDsp.ts#L212-L219); [sound.ts](../../../src/traffic/sound.ts#L139-L153); [feature.ts](../../../src/traffic/feature.ts#L61-L62)): Traffic cars are pulse + 3 sines; horns are clipped sines; breaking glass plays random `3.2–8 kHz` sine chimes. `traffic/sound.ts:140` assumes velocity along `-Z` (ignoring `roadHeading(s)`), `traffic/feature.ts:61-62` zeroes listener velocity in `cinema` view, and the player engine lacks camera distance/Doppler in `cinema` shots. Panning has no front/back or overhead cues.
4. **One mono slapback delay instead of real spaces** ([audio.ts](../../../src/audio/audio.ts#L49-L57); [echo.ts](../../../src/audio/echo.ts#L11-L15)): One `DelayNode` (`38–130 ms`) processes the full mix (echoing cockpit gearbox whine and gulls alike), with no cliff asymmetry, tunnel tail, bridge body, or cabin acoustics.
5. **Double limiting, no ducking, and idle CPU on pause** ([soundscape.ts](../../../src/audio/soundscape.ts#L50-L53); [audio.ts](../../../src/audio/audio.ts#L42-L67)): `Math.tanh` clips the mix before a `-8 dB / 9:1` `DynamicsCompressorNode`, pumping everything during crashes. `setPaused(true)` only ramps gain to 0; the worklet keeps burning CPU.
6. **Missing systems**: Police sirens, helicopter, spike strip/blown tyre, rain/puddles/wipers/thunder, fog/night/town, `bendAhead` warnings, speed traps, races, achievements, UI clicks, photo shutter, and radio ducking.

---

## 2. Architecture: One Unified Worklet Signal Path

### Single-Path Guarantee (Live Browser = Offline Tests = Preview WAVs)
**Every piece of audio DSP—sample playback, engine synthesis, traffic/police/weather synthesis, spatialisation, environmental & cabin reverb, 7-bus mixing, sidechain ducking, and true-peak limiting—runs inside one pure-TypeScript `SoundGraph` hosted by a single `AudioWorkletProcessor`.**
- The Web Audio graph contains **only**: optional `radioInput: GainNode` → `AudioWorkletNode` (`1` stereo input, `1` stereo output) → `masterGain: GainNode` → `destination`. There are **zero** `AudioBufferSourceNode`s, `ConvolverNode`s, or `DynamicsCompressorNode`s outside the worklet.
- **Samples in the worklet (`WorkletSampleBank`)**: Nothing audio loads before the Drive click. After the Drive click, the main thread fetches `manifest.json` and `.m4a` files progressively in idle slices (`requestIdleCallback`), loading the shared bank plus **only the chosen car's engine pack** (never pre-fetching the other 9 cars). Each file is decoded with `context.decodeAudioData()`, quantised to **`Int16Array`** (`96 dB` SNR, 50% RAM of `Float32`), and transferred zero-copy to the worklet. On `setCar(nextId)`, the previous car's engine samples are evicted on both main thread and worklet before loading `nextId`. `SamplePlayer` (32-voice pool inside `SoundGraph`) handles fractional-rate pitch, seamless crossfaded looping (`loopStart`/`loopEnd`), spatialisation, per-car eviction, and automatic fallback to worklet DSP if a sample is missing or still loading.
- **Offline tests & WAV previews**: `OfflineRenderer` instantiates the **exact same `SoundGraph`**, feeds decoded `Int16Array` samples (via Node WAV/PCM loader) and an optional stereo `radioIn` buffer into `SoundGraph.render(outL, outR, radioL, radioR)`, so vitest and listening previews exercise 100% of the shipped sample, reverb, ducking, and limiter code.
- **Disk & active decoded PCM RAM budget**:
  - **Shared bank**: Right-sized loops (`4–10 s`) and transients stored as `Int16Array` (`48 kHz` for transients/broadband, `24 kHz` for low-band beds/textures) target **`~8.4 MB` compressed `.m4a`** (`128 kbps` mono / `192 kbps` stereo) and **`~25.0 MB` decoded RAM** (hard cap **`≤ 32 MB`**).
  - **Per-car multi-RPM engine packs** (10 cars on disk, **only 1 active in RAM**): Each ICE car allocates up to `~2.1 MB` compressed `.m4a` (up to 5 RPM bands × 2 load states `on`/`off` + car-specific startup/shift/exhaust transients) and each EV up to `~1.4 MB` (4 speed/load/regen whine bands + mechanical shift/cabin transients), totaling **`~19.6 MB` compressed** across all 10 cars (`≤ 21.0 MB` cap). One active car pack decodes to **`~6–9 MB` Int16 PCM** (hard cap **`≤ 16 MB`** per car).
  - **Combined hard caps**: All audio files together **`≤ 30,000,000` bytes (`30 MB`)**; every single file **`< 25 MiB`** (`26,214,400` bytes); active decoded worklet PCM **`≤ 48 MB`** (`≤ 32 MB` shared + `≤ 16 MB` active car). Synthesis alone requires `0 MB` of engine samples and remains a complete base and fallback whenever recordings are unavailable or still loading.

### Signal Graph, Mixing, Ducking & Loudness
```text
Worklet (SoundGraph — 100% pure TypeScript, runs in AudioWorkletNode AND OfflineRenderer):
  [EngineRig + Multi-RPM/FX Samples] ► EngineBus ───┬─► ExtReverbSend (ER + 8-ch Hadamard FDN) ─┐
  [ChassisDsp + Tyre/Wind Samples] ► ChassisBus ──┼─► CabinResonator / CabinFilter (cockpit) ─┤
  [Crash/Glass/Spike Samples+DSP] ─► ImpactBus ───┼─► SidechainDucker (triggers ducking) ─────┼─► MixBus
  [Traffic/Sirens/Heli + Samples] ─► WorldBus ────┼─► Spatial(Doppler+ITD+Shelf+AirLP) ───────┤     │
  [Surf/Rain/Fog/Night/Town] ──────► AmbienceBus ─┘                                           │     ▼
  [bendAhead/Race/Trap/UI/Shutter] ► UiCueBus ────► (Dry, bypasses reverb & cabin filter) ────┤ TruePeak
  [Worklet Input 0: Radio Audio] ──► RadioBus ────► CockpitSpeakerEQ / ExtMuffle ─────────────┘ Limiter
                                                                                                (-1 dBTP)
Main Thread (AudioController): WorkletNode ──► masterGain ──► destination  (suspend() on pause)
```
- **Loudness targets (ITU-R BS.1770-4 K-weighted)**: Cruise **`-18 LUFS` (±1.5)**; WOT / Level-5 chase **`-14 LUFS` (±1.5)**; Momentary max **`-10 LUFS`**; True Peak **`≤ -1.0 dBTP`** via pure-TS `TruePeakLimiter` (`16`-sample lookahead, `4x` polyphase Kaiser-sinc FIR true-peak detect, `-1.5 dBFS` threshold, instant lookahead gain drop / `60 ms` rel, hard clamp `±0.891`).
- **Bus nominals**: `EngineBus -16` WOT / `-26` idle; `ChassisBus -22`; `WorldBus -20` (sirens `-15`); `AmbienceBus -28` (`-20` stopped); `ImpactBus` peaks `-3 dBFS`; `UiCueBus -18`; `RadioBus -20`.
- **Sidechain ducking (pure-TS dB envelope followers inside `SoundGraph`)**:
  - `ImpactBus > -12 dBFS` → `EngineBus -4 dB` (`10/280 ms`), `AmbienceBus -8 dB`, `RadioBus -10 dB` (`15/600 ms`).
  - `PoliceSiren` proximity `> 0.5` → `RadioBus -6 dB` (`80/500 ms`), `AmbienceBus -4 dB`.
  - `UiCueBus` active (`bendAhead`, race countdown, busted) → `RadioBus -6 dB`, `EngineBus -2.5 dB` (`30/350 ms`).
  - `speed > 35 m/s` → fades `AmbienceBus` down to `-14 dB` under aerodynamic wind.

### Spatialisation, Camera Perspectives & Pure-TS Reverb
- **3D Doppler & Binaural-Lite (`src/audio/dsp/spatial.ts`)**: Source velocities use true `roadHeading(s)`; listener velocity uses camera frame delta `(pos - prevPos)/dt` snapped on cuts (fixing `cinema` Doppler). Clamped Doppler `clamp((343 + vL)/(343 + vS), 0.65, 1.55)` (`20 ms` smooth). Azimuth `atan2(right·d, fwd·d)` drives equal-power pan (collapsing `< 3 m`), `0–0.55 ms` contralateral ITD delay, rear pinna high-shelf (`-3.5 dB` above `3.5 kHz` when `fwd·d < 0`), elevation high-shelf/decorrelation for the overhead helicopter, inverse rolloff `1/(1+(d/dRef)^1.35)` (`dRef`: traffic `8`, sirens `22`, heli `45`, cinema-player `10 m`), and air-absorption LPF `lerp(18000, 1100, clamp01(d/140)^0.7)`.
- **Cameras (`60 ms` crossfade, instant on `cinema` cut)**: `cockpit` isolates exterior (`LPF 1.6 kHz`, `-9 dB`), boosts firewall bass (`+4 dB @ 65–140 Hz`), activates `CabinResonator`, and raises wipers/windscreen rain; **`vanquish` Volante** uses open-top cabin (`35%` isolation, `LPF 5.8 kHz`). `hood` boosts intake/spray; `bumper` boosts asphalt/joints/whoosh; `wheel` pans `±0.55` to `wheelSide` with loud tyre scrub/gravel/brakes; `cinema` applies distance/azimuth/Doppler to the player car; `photo` ramps dynamic buses to `0` in `50 ms`, keeping quiet coast (`-26 LUFS`) + shutter click on PNG save.
- **Reverb (`src/audio/dsp/reverb.ts`)**: Pure-TS **6-tap directional Early Reflections + 8-channel Walsh-Hadamard FDN** (`~0.05 ms/quantum`, `< 0.5 MB` RAM) morphing smoothly with zero clicks across spaces:
  - **Open Coast**: `RT60 = 0.22 s`, pre-delay `18 ms`, LP `2.2 kHz`, wet `-20 dB`.
  - **Rock Cutting** (`walls: 0..1` from `cutHeight(s)`): Left-biased ER cluster (`12–42 ms`, pan `-0.7` inland cliff), `RT60 = 0.55 s`, LP `4.5 kHz`, wet `-18 → -7 dB`.
  - **Bridge** (`onBridge(s)`): Open under-deck metallic slap, `RT60 = 0.45 s`, pre-delay `28 ms`, BP `180–1600 Hz`, wet `-11 dB` + `25 m` deck expansion-joint thumps.
  - **Tunnel** (`tunnel: 0..1` from Task 19): Dense concrete cylinder, `RT60 = 1.85 s`, pre-delay `8 ms`, warm `120–900 Hz` body + `3.5 kHz` flutter, wet `-3.5 dB` on exhaust/sirens; ducks surf/gulls/rain `-18 dB`.
  - **Cabin**: Dedicated 4-tap damped `CabinResonator` (`RT60 = 0.09 s`, `120–450 Hz` warmth; halved on open-top `vanquish`).

### CPU Budget, Muted-Safe Lifecycle & Non-Flaky Timing Measurement
- **Budgets**: Audio thread (128 samples @ `48 kHz` = `2.667 ms`): **median `≤ 0.40 ms/quantum` (`15%`), p99 `≤ 0.55 ms/quantum` (`20.6%`)** in worst-case Level-5 rain chase (player hybrid engine + 4 multi-RPM sample voices + 6 traffic + 3 sirens + heli + 32-voice sample pool + FDN reverb + ducker + limiter). Main thread: **`≤ 0.15 ms/frame`** (`60 Hz` reusable 64-float `Float32Array` snapshot + event dispatch).
- **Muted-safe & zero pre-Drive audio**: Zero `AudioContext` and zero audio network fetches (`manifest.json` or `.m4a`) before the user clicks Drive; `?mute` starts muted without altering `Preferences.volume` and defers sample fetches until unmuted (dev `?mute&samples` loads and decodes silently for automated checks); `setPaused(true)` ramps `masterGain` to `0` over `35 ms` then calls `context.suspend()` (`0%` CPU); `onstatechange` re-arms gesture unlock.
- **Trustworthy timing measurement (no parallel-build flakes)**:
  1. In `npm test` (`tests/audioCore.test.ts`): measures **process CPU time** via `process.cpuUsage()` (unaffected by sibling worktree preemption) with a regression ceiling (`< 1,200 ms` CPU for `4 s` worst-case audio = `< 30%` of one core) plus steady-state allocation check (`heapUsed` delta `< 256 KB` across 1,500 quanta).
  2. Dedicated serial benchmark (`node scripts/audio/bench.mjs`, run by the integrator after S6 and in Task 26 on an otherwise idle machine): 1 s JIT warmup + 5 trials × 4 s worst-case chase, asserting trial-median `≤ 0.40 ms/quantum` and `p99 ≤ 0.55 ms/quantum` (both `cpuUsage` and `hrtime.bigint`) and main-thread `packFrame + spatial` `p99 ≤ 0.15 ms`.

---

## 3. Engines: Hybrid Physical Core + Multi-RPM Sample Layers & 10 Verified Recipes

**Method (Synthesis Base + Recorded Multi-RPM Layers)**:
- **Physical Synthesis Core (`EngineRig`, always active as base & complete fallback)**: Runs inside `SoundGraph` with exact per-cylinder firing-angle pulse trains split across banks, **2x-oversampled asymmetric waveshaping** (eliminating high-RPM foldback aliasing), **split on-load combustion vs. off-load overrun spectra** (`10–16 dB` harmonic drop + hollow manifold pumping + stochastic overrun crackle on lift), **4 fixed exhaust-body formants + 2 RPM-tracked resonators** (per-sample smoothed coefficients), and independent turbo/supercharger/hybrid/EV layers. With zero engine samples loaded, synthesis alone delivers full dynamic range, accurate firing orders, and all 10 distinct car signatures.
- **Recorded Multi-RPM Engine Layers (`EngineSampleLayer`, loaded per chosen car after Drive click)**: The extra `15 MB` budget (`15 → 30 MB`) funds per-car recorded multi-RPM loop packs (`up to 5 RPM bands × 2 load states [on/off]` for each ICE car, e.g. idle / low / mid / upper-mid / high, plus `4 speed/load/regen bands` for each EV, and car-specific startup/shift/BOV/backfire transients). Each band stores its reference `rpm`, `load: 'on' | 'off'`, `loopStart`, and `loopEnd`. Inside `SoundGraph`, `EngineRig` selects the two bracketing RPM bands for both `on` and `off` load (at most 4 concurrent voices from `SamplePlayer`'s 32-voice pool), pitch-shifts each band by `clamp(rpm / band.rpm, 0.55, 1.85)`, applies equal-power RPM crossfades and smooth load crossfades, and blends the recorded grain over the physical core (`0 → 0.65` over `250 ms` once decoded) with complementary shelving so total loudness stays within `±1.5 dB` of synthesis-only.
- **Graceful Sourcing & Fallback**: Only approved no-account sources and licences are used (Sonniss GDC, Wikimedia Commons, OpenGameArt; Poly Haven/ambientCG/Freesound only if unauthenticated CC0/CC BY downloads work—never create accounts, never invent URLs). If clean multi-RPM recordings exist for an engine family (e.g. cross-plane V8, flat-plane V8, V12, V6, EV whine) rather than a specific hypercar, a car pack may use tuned/formant-matched family recordings or a partial subset of bands; if suitable multi-RPM recordings cannot be found at all, the car pack is omitted and `EngineRig` runs cleanly on 100% synthesis with zero errors.

**Engine-layout verification & explicit uncertainties**: Verified real layouts for all 10 cars—specifically **`one1` uses a 90° cross-plane crank** (matching updated Task 8 `v8cross`; Koenigsegg introduced its first flat-plane crank on the **`jesko`**). *Uncertainties flagged*: (a) **2025 McLaren W1** (`MHP-8` 4.0 L 90° flat-plane TT V8 + E-module to 9,200 rpm) exhaust formant frequencies and E-module mix ratio are acoustic estimates due to sparse public dyno audio; (b) **One:1** exact cross-plane firing order (both 90° V8 orders yield identical `90-180-270-180` bank unevenness and `0.5x/1.5x` sub-orders); (c) **Nevera R** helical gear tooth counts and **Taycan** 2nd-gear shift point (`~95 km/h` estimated); (d) **Vanquish Volante** assumed top-down unless its mesh is roof-closed.

| CarId | Verified Layout (Idle–Redline) | Crank / Motor Orders | Exhaust Formants (Hz) | Forced Ind. / E-Motor | Shift & Overrun DNA |
|---|---|---|---|---|---|
| `gt3` | 6.2 L NA 90° V8, **cross-plane** (`1100–7500`) | `[0,1,1,0,1,0,0,1]`; `4/rev` + heavy `0.5x/1.5x` | `92, 310, 780, 2150` | None; loud straight-cut gear whine `27 Hz/(m/s)` | `55 ms` dog-box cut + bang; raw overrun pops |
| `vanquish` | 5.2 L TT 60° V12 (`750–7000`, **open-top**) | 12-cyl `60°` (`6/rev`); silky `3x/6x/12x` | `78, 220, 640, 1750` | Soft TT `2.8–6.8 kHz`, muffled BOV | `70 ms` smooth ZF auto; warm overrun burble |
| `emira` | 3.5 L SC 60° V6 (`800–6800`) | 6-cyl `120°` (`3/rev`); `1.5x/3x/4.5x` | `115, 390, 1050, 2600` | Crank-locked TVS SC whine `0.42·rpm` + 2x (`Q=9`) | `110 ms` manual gate clunk; mid-engine lift burble |
| `taycan` | Dual-Motor AWD EV, 2-spd (`0–16000`) | No firing; `1.0:1.06` helical + sport triad (`0.018/0.036/0.054·rpm`) | Cabin `140, 420` | `8 kHz` inverter shimmer; smooth regen | Audible 2-speed rear mechanical shift thump |
| `p1` | 3.8 L TT 90° V8, **flat-plane** + IPAS (`950–8300`) | `[0,1,0,1,0,1,0,1]` (`4/rev`); `2x/4x` wail | `118, 410, 1140, 2850` | Roof snorkel + TT `3.2–9.2 kHz` + loud BOV; e-fill `180–1400 Hz` | `35 ms` SSG DCT snap + blue-flame crackle |
| `765lt` | 4.0 L TT 90° V8, **flat-plane** (`950–8100`) | Even flat-plane (`4/rev`); raspy `2x/4x/6x` | `132, 460, 1280, 3200` (`Q=3.2` Ti) | Tight TT `3.6–9.8 kHz` + sharp wastegate | `30 ms` violent DCT bark; gunshot overrun |
| `w1` | 4.0 L TT 90° V8, **flat-plane** + E-mod (`1050–9200`) | Even flat-plane (`4/rev`); `613 Hz` top | `145, 520, 1480, 3600` | Twin-scroll TT `4.0–10.5 kHz` + e-motor `300–2600 Hz` | `25 ms` razor DCT crack; taut high crackle |
| `nevera` | Quad-Motor AWD EV, 1-spd (`0–20000`) | No firing; 4 motors (`±0.4–1.8%` steer/slip detune) `0.14x/0.28x·rpm` | Stereo `260, 980` | `10 kHz` SiC PWM load whine; intense regen | Zero shifts; wide choral hyper-EV shriek |
| `one1` | 5.0 L TT 90° V8, **cross-plane** (`900–8250`) | `[0,1,1,0,1,0,0,1]`; deep `0.5x/1.5x` + `4/rev` | `80, 250, 820, 2250` | 1.8 bar TT rush `2.4–8.2 kHz` + booming `stu-tu-tu` flutter | `45 ms` heavy DCT boom; deep cannon pops |
| `jesko` | 5.0 L TT 90° V8, **flat-plane** (`950–8500`, 9-spd LST) | Even flat-plane (`4/rev`), `2.2x` crank rev slew | `98, 340, 1120, 2900` | High-flow TT `2.9–9.4 kHz` + anti-lag downshift hiss | `15 ms` near-zero-gap LST rapid metallic snap |

---

## 4. Every Other Sound & Per-Car Engine Packs (Sources, Fallbacks & Budgets)

Encoded to `48 kHz` AAC-LC `.m4a` (`128–192 kbps` mono / `192 kbps` stereo; `40 ms` crossfaded loop seams `≤ -50 dBFS` post-decode). Approved no-account sources and licences only: **Sonniss GDC** → **Wikimedia Commons** → **OpenGameArt** (Poly Haven/ambientCG lack general SFX; Freesound only if unauthenticated CC0/CC BY download works—never create accounts, never invent URLs). Every file stays `< 25 MiB`; nothing audio loads before the Drive click; engine packs load **only for the chosen car**.

| Group | Sounds (`SampleId`s) | Search Terms & Acceptance Criteria | Self-Made / Worklet DSP Fallback | Disk / Active PCM RAM |
|---|---|---|---|---|
| **Per-Car Multi-RPM Engine Packs** *(10 packs on disk, 1 active in RAM)* | Per car (`<car>_on_1..5`, `<car>_off_1..5` for 8 ICE; `<car>_ev_1..4` for 2 EVs; plus car startup/shift/exhaust transients) | Sonniss/Wikimedia/OGA: `"V8 dyno steady RPM"`, `"V12 exhaust loop"`, `"V6 supercharger"`, `"electric motor whine"`, `"sports car rev"`; dry mono, steady pitch `±1.5%`, SNR `> 35 dB`, seamless loop `≤ -50 dBFS` | Full physical `EngineRig` synthesis (`engineRig.ts`) — works standalone with 0 engine files | `19.60 MB` all 10 (`≤ 21.0`) / `~8.0 MB` active (`≤ 16.0`) |
| **Shared Engine FX** | `shift_dct/dog`, `backfire_1..3`, `bov_whoosh`, `wastegate_flutter`, `start_v8/v12/ev` | Sonniss/Wikimedia: `"exhaust backfire"`, `"turbo blow off"`, `"sports car start"`; dry mono, SNR `> 35 dB`, peak `< -1 dBFS` | Nonlinear impulse resonator + filtered burst (`engineRig.ts`) | `0.55 / 1.80 MB` |
| **Tyres, Road & Chassis** | `tyre_roll_dry/wet`, `tyre_scrub/squeal`, `gravel_loop`, `puddle_splash`, `wind_ext/int`, `wiper_swish`, `brake_squeak`, `bridge_joint` | Sonniss/OGA: `"tire screech asphalt"`, `"gravel driving loop"`, `"car wiper rain"`, `"wind rush"`; steady RMS `±2 dB` over `4–8 s` | Stick-slip FM squeal, cavity road noise, groove-rate rumble (`chassisDsp.ts`) | `1.50 / 5.80 MB` |
| **Crashes & Damage** | `crash_light`, `crash_heavy_1..2`, `barrier_hit`, `metal_scrape`, `glass_shatter/crack`, `spike_puncture`, `tyre_flap`, `radiator_hiss` | Sonniss/Wikimedia: `"car crash metal"`, `"windshield shatter"`, `"metal scrape"`, `"tire blowout"`; attack `< 5 ms`, BW `≥ 14 kHz` | Sub-thud + modal metal bank + granular debris + steam hiss (`envDsp.ts`) | `0.70 / 1.80 MB` |
| **Traffic & Police** | `siren_wail/yelp/phaser`, `heli_rotor/turbine`, `horn_car/truck/bike`, `air_brake`, `pass_whoosh_1..2` | Wikimedia/Sonniss: `"police siren wail yelp"`, `"helicopter hover loop"`, `"semi truck air horn"`, `"air brake hiss"`; isolated mono | 6 band-limited traffic voices (`trafficDsp.ts`); FM sirens + `20 Hz` rotor (`policeDsp.ts`) | `1.25 / 3.20 MB` |
| **Weather, Coast & Town** | `surf_bed`, `wave_break_1..2`, `gulls_1..3`, `rain_ext/int`, `thunder_1..2`, `foghorn`, `night_crickets`, `town_bed`, `ped_jump` | Wikimedia/Sonniss/OGA: `"ocean surf stereo"`, `"seagulls coastal"`, `"rain car roof"`, `"distant thunder"`, `"foghorn"`, `"night crickets"`; `6–10 s` | Swell-modulated surf, formant gulls, droplet rain, sub thunder, brass foghorn (`envDsp.ts`) | `4.00 / 11.80 MB` |
| **Warnings, Modes & UI** | `bend_tight/severe`, `trap_chirp`, `race_beep/go`, `wanted/escaped/busted`, `achieve`, `near_miss`, `ui_hover/click`, `paint_spray`, `photo_shutter` | OGA/Wikimedia: `"camera shutter DSLR"`, `"spray paint hiss"`, `"minimal UI click"`; `0.05–1.5 s`, clean tail to `-70 dBFS` | Pure-TS FM/bell/wood transient synths (`envDsp.ts`) | `0.40 / 0.60 MB` |
| **Total** | **58 shared + up to ~110 per-car engine assets** | Manifest records `car?`, `rpm?`, `load?`, `author`, `sourceUrl`, `licence`, `bytes`, `sha256`, `loopStart`, `loopEnd` | 100% playable with 0 downloaded files (synthesis alone) | **`28.00 MB` disk (`≤ 30`) / `~33.0 MB` active RAM (`≤ 48`)** |

---

## 5. File Layout, Interfaces & Legacy Migration

```text
src/audio/
  types.ts              # Public Audio interface, frames, events, recipes, manifest (~170 L)
  audio.ts              # Main-thread controller, AudioWorkletNode, radio input, mute/pause (~260 L)
  soundscape.worklet.ts # Thin AudioWorkletProcessor wrapping SoundGraph (1 stereo in/out) (~65 L)
  offline.ts            # Headless 48 kHz WAV renderer + LUFS/Goertzel/RT60/seam metrics (~180 L)
  lab.ts                # ?lab=sound interactive verification page (~260 L)
  dsp/{primitives,reverb,spatial}.ts     # Smoothed Biquad, 2x sat, ER+FDN, Doppler/ITD (~540 L)
  engine/{recipes,engineRig}.ts          # 10 verified car recipes + hybrid/EV rig (~620 L)
  world/{chassisDsp,trafficDsp,policeDsp,envDsp}.ts  # Fallbacks + continuous DSP (~900 L, ≤260 L ea)
  samples/{manifest,bank,player}.ts      # Main-thread per-car Int16 loader + 32-voice player (~380 L)
  mixer/graph.ts        # Pure-TS 7-bus SoundGraph, SidechainDucker, TruePeakLimiter (~320 L)
scripts/assets/audio.mjs                 # Approved download, trim, crossfade, AAC encode, manifest (~260 L)
scripts/audio/{render-previews,bench}.mjs # Offline preview WAVs + serial CPU benchmark (~220 L)
```

```ts
// src/audio/types.ts
export type CarId = 'gt3'|'vanquish'|'emira'|'taycan'|'p1'|'765lt'|'w1'|'nevera'|'one1'|'jesko';
export type ConditionsId = 'golden'|'dusk'|'night'|'rain'|'fog';
export type CameraView = 'chase'|'far'|'cockpit'|'hood'|'bumper'|'wheel'|'cinema'|'photo';
export type SirenMode = 'off'|'wail'|'yelp'|'phaser';

export interface AudioFrame {
  readonly dt: number;
  readonly engine: { readonly rpm: number; readonly load: number; readonly brake: number;
    readonly speed: number; readonly gear: number; readonly redline: number; readonly limiter: boolean };
  readonly chassis: { readonly speed: number; readonly slip: number; readonly offroad: number;
    readonly scrape: number; readonly rumble: -1|0|1; readonly tyreDamaged: boolean;
    readonly radiatorDamage: number; readonly bridgeJoint: boolean; readonly wet: number };
  readonly env: { readonly walls: number; readonly bridge: boolean; readonly tunnel: number;
    readonly town: number; readonly conditions: ConditionsId; readonly seaPan: number };
  readonly camera: { readonly view: CameraView; readonly pos: readonly [number, number, number];
    readonly fwd: readonly [number, number, number]; readonly right: readonly [number, number, number];
    readonly carPos: readonly [number, number, number]; readonly carVel: readonly [number, number, number];
    readonly cut: boolean; readonly wheelSide?: -1|1 };
}
export interface TrafficAudioVoice {
  readonly id: number; readonly kind: 'four'|'eight'|'diesel'|'truck'|'bus'|'bike'|'supercar';
  readonly pos: readonly [number, number, number]; readonly vel: readonly [number, number, number];
  readonly speed: number; readonly accel: number; readonly horn: boolean; readonly airBrake: boolean;
}
export interface PoliceAudioState {
  readonly units: ReadonlyArray<{ readonly id: number; readonly pos: readonly [number, number, number];
    readonly vel: readonly [number, number, number]; readonly siren: SirenMode }>;
  readonly helicopter: { readonly active: boolean; readonly pos: readonly [number, number, number];
    readonly vel: readonly [number, number, number] } | null;
}
export type AudioEvent =
  | { type: 'shift'; direction: 'up'|'down'; gear: number }
  | { type: 'barrierImpact'; speed: number; side: -1|0|1 }
  | { type: 'vehicleCrash'; speed: number; heavy: boolean; glass: boolean }
  | { type: 'whoosh'; strength: number; pan: number }
  | { type: 'spikeHit' }
  | { type: 'bendAhead'; grade: 'tight'|'severe'; direction: -1|1; distance: number }
  | { type: 'speedTrap'; record: boolean }
  | { type: 'race'; cue: 'beep'|'go'|'win'|'lose' }
  | { type: 'pursuit'; cue: 'wanted'|'escaped'|'busted'; level?: number }
  | { type: 'score'; cue: 'nearMiss'|'achievement' }
  | { type: 'ui'; cue: 'hover'|'click'|'paint'|'carStart'|'photoShutter' };

export interface Audio {
  setCar(id: CarId): void;
  update(frame: AudioFrame): void;
  traffic(voices: readonly TrafficAudioVoice[]): void;
  police(state: PoliceAudioState): void;
  event(e: AudioEvent): void;
  getRadioInput(): GainNode | null;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}
```
**`bendAhead` handling**: No polling or cooldown—Task 3B emits `{ type: 'bendAhead', grade, direction, distance }` once per sharp section via `EventBus` (gentle bends emit nothing and stay silent). `Audio` plays a crisp single chime panned `±0.45` (`-20 LUFS`) for `tight`, and a double-pulse urgent chime panned `±0.65` (`-16.5 LUFS`, ducking radio `-6 dB`) for `severe`.

**Keeping the repo & tests green across every task**: During `S1`–`S5`, all existing files (`src/audio/{audio,dsp,echo,engineDsp,ambientDsp,coastDsp,trafficDsp,soundscape,soundscape.worklet}.ts`, `src/traffic/sound.ts`, `tests/audio.test.ts`, `tests/trafficAudio.test.ts`) stay untouched so `npm test` stays green on every commit. In **`S6`** (cutover), `audio.ts`, `soundscape.worklet.ts`, `src/traffic/sound.ts`, and `src/traffic/feature.ts` switch to `SoundGraph`; obsolete legacy files (`dsp.ts`, `echo.ts`, `engineDsp.ts`, `ambientDsp.ts`, `coastDsp.ts`, `trafficDsp.ts`, `soundscape.ts`) are deleted in the same commit; `tests/audio.test.ts` and `tests/trafficAudio.test.ts` are migrated in place to assert every legacy guarantee plus the new behaviors against `SoundGraph` and the new `src/traffic/sound.ts`.

---

## 6. Implementation Tasks (`S1`–`S7`, Replacing Plan Tasks 15–17)

> Integrator boundary: None of `S1`–`S7` edit `src/game/{features,game,scene}.ts`, `src/ui/{menu,hud}.ts`, `src/core/{settings,input}.ts`, `index.html`, or `README.md`. Any required wiring is returned as text for the integrator.

- **`S1`: Core DSP, Unified `SoundGraph`, Spatialiser, FDN Reverb & Offline Harness** *(Deps: Plan Task 1; runs first before `S2`–`S5`)*
  - *Files*: Create `src/audio/{types,offline}.ts`, `src/audio/dsp/{primitives,reverb,spatial}.ts`, `src/audio/samples/player.ts`, `src/audio/mixer/graph.ts`, `tests/audioCore.test.ts`.
  - *Assertions*: `OversampledSaturator` alias `< -48 dB` on `10 kHz` sine; smoothed `Biquad` max step `< 0.02`; rear source (`fwd·d = -1`) `-2.5+ dB` at `6 kHz` & `0.3–0.55 ms` ITD at `±90°`; Schroeder `RT60` within tolerance (`open 0.18–0.28`, `cutting 0.45–0.68`, `bridge 0.35–0.55`, `tunnel 1.60–2.10`, `cabin 0.06–0.13 s`) with `cutting` left ER `≥ 3 dB` over right; `ImpactBus` ducks `RadioBus` `9–11 dB` within `25 ms` (tested via `radioIn` buffer); limiter caps `+12 dB` overload `≤ 0.891`; `SamplePlayer` supports 32 voices, seamless crossfaded looping (`loop seam ≤ -50 dBFS`), and per-car sample eviction (`unloadCar` frees active voices and reduces decoded byte count by the evicted pack's exact bytes); `process.cpuUsage()` for `4 s` full-load `< 1,200 ms` and steady-state `heapUsed` delta `< 256 KB`.
  - *Commit*: `feat: add unified worklet audio graph and offline harness`
- **`S2`: 10-Car Physical Engine Rig, Multi-RPM Sample Blending & Verified Recipes** *(Deps: Plan Task 2, `S1`; **parallel** with `S3`, `S4`, `S5`)*
  - *Files*: Create `src/audio/engine/{recipes,engineRig}.ts`, `tests/audioEngines.test.ts`.
  - *Assertions*: With **synthesis alone** (zero engine samples loaded): at `4000 RPM` WOT, Goertzel peak within `±3%` of `(4000/60)*cyl/2` (`emira=200`, all V8s `=266.7`, `vanquish=400 Hz`); cross-plane group (`gt3`, `one1`) `0.5x` crank order (`33.3 Hz`) exceeds flat-plane group (`p1`, `765lt`, `w1`, `jesko`) by `≥ 6 dB`; WOT spectral centroid exceeds off-load overrun by `≥ 18%` for all 8 ICE cars; `emira` SC peak within `±3%` of `1680 Hz`; `taycan`/`nevera` have no firing peak `< 120 Hz` and pitch scales linearly with speed (`R² > 0.98`); `vanquish` open-top cockpit passes `≥ 4 dB` more `> 2.5 kHz` than `gt3`; every pair of the 10 cars differs by `≥ 10%` in spectral centroid or harmonic-ratio vector; all samples finite in `[-1, 1]`. With **multi-RPM recorded bands loaded** (partial or full): crossfade across RPM bands and `on`/`off` load produces no clicks (`max step < 0.05`), keeps loudness within `±2 dB` of synthesis-only, and falls back cleanly when bands are evicted or absent.
  - *Commit*: `feat: add physical engine synthesis for all ten cars`
- **`S3`: Sample Pipeline, Approved Manifest & Lazy Per-Car Worklet Int16 Bank** *(Deps: Plan Task 1, `S1`; **parallel** with `S2`, `S4`, `S5`)*
  - *Files*: Create `scripts/assets/audio.mjs`, `public/assets/audio/manifest.json`, `src/audio/samples/{manifest,bank}.ts`, `tests/sampleManifest.test.ts`. Returns `README.md` credits table as text.
  - *Assertions*: Every manifest entry has `author`, approved real `sourceUrl`, `licence` in `CC0|CC-BY-3.0|CC-BY-4.0|PD|Sonniss-GDC`, matching `sha256`; total compressed across all audio files `≤ 30,000,000` bytes; every single file `< 25 MiB` (`26,214,400` bytes); shared bank decoded Int16 PCM `≤ 32 MB`, every single car's engine pack decoded Int16 PCM `≤ 16 MB`, and active decoded PCM (shared + any 1 car) `≤ 48 MB`; every loop seam `≤ -50 dBFS`; `SampleBank` makes zero fetches before Drive click, fetches only `car === activeCar` for engine packs, evicts previous car samples on `setCar()`, and handles missing/omitted multi-RPM engine recordings via DSP fallback with zero throw and finite output.
  - *Commit*: `feat: add licensed audio sample pipeline and worklet bank`
- **`S4`: Chassis, Road, Weather, Coast & Town Soundscape** *(Deps: Plan Task 18, `S1`; **parallel** with `S2`, `S3`, `S5`)*
  - *Files*: Create `src/audio/world/{chassisDsp,envDsp}.ts`, `tests/audioWorld.test.ts`.
  - *Assertions*: Rumble strip at `20 m/s` peaks within `±3%` of `62.5 Hz` (`≥ 4 dB` active side); wet road adds `≥ 6 dB` in `2–6 kHz`; cockpit vs. exterior rain shifts tilt `≥ 4 dB`; fog triggers `140–220 Hz` foghorn; night idle raises `3.5–6.5 kHz` crickets `≥ 5 dB` over golden; bridge expansion joints pulse every `25 m / speed ± 20 ms`; surf pans toward `seaPan` (`≥ 3 dB` ILD); tunnel crossfade max sample jump `≤ 0.05`.
  - *Commit*: `feat: add chassis, weather, coast and town soundscape`
- **`S5`: Traffic, Police, Crashes, `bendAhead` & Game/UI Audio** *(Deps: Plan Tasks 3B, 4, 11, 13, 14, `S1`; **parallel** with `S2`, `S3`, `S4`)*
  - *Files*: Create `src/audio/world/{trafficDsp,policeDsp}.ts`, `tests/audioChase.test.ts`.
  - *Assertions*: Curved-road passing vehicle Doppler `> 1.12` closing / `< 0.89` receding; truck horn `< 230 Hz` vs. bike `> 480 Hz`; sirens sweep `650–1500 Hz` (`wail 0.15–0.3 Hz`, `yelp 2.5–4 Hz`); helicopter peaks at `18–24 Hz` modulation + `1.6–2.2 kHz` turbine; `spikeHit` yields puncture hiss + tyre-flap rate `speed/(2πr) ± 5%`; `bendAhead` `tight` emits 1 pulse panned `≥ 3 dB` toward `direction`, `severe` emits 2 pulses within `300 ms` and `≥ 3 dB` louder, no event = silence; heavy crash RMS `≥ 2x` light bump and `≤ 0.891`.
  - *Commit*: `feat: add traffic, police, crash and game event audio`
- **`S6`: Cutover, Legacy Cleanup, Radio Hook & Caller Wiring** *(Deps: Plan Tasks 2, 3B, 4, 11, 13, 14, 18, 25; `S1`–`S5`)*
  - *Files*: Modify `src/audio/{audio,soundscape.worklet}.ts`, `src/traffic/{sound,feature}.ts`, `src/police/feature.ts`, `tests/{audio,trafficAudio}.test.ts`; create `tests/audioLifecycle.test.ts`; delete obsolete `src/audio/{dsp,echo,engineDsp,ambientDsp,coastDsp,trafficDsp,soundscape}.ts`. Returns wiring text for `src/game/game.ts` (`startAudio`, `setCar`, `AudioFrame`, forwarding `bendAhead` & `GameEvent`s, `photo` view), `src/ui/menu.ts`, and `README.md`.
  - *Assertions*: Zero `AudioContext` and zero audio fetches before Drive click; after Drive click only shared assets and the chosen car's engine pack are requested (never other cars' engine packs); `?mute` yields RMS `0` and zero sample fetches (while `?mute&samples` loads/decodes silently); `setPaused(true)` reaches `≤ -80 dBFS` within `150 ms` and calls `suspend()`; 20 `setCar()` cycles leave active node delta `0` and active decoded PCM `≤ 48 MB`; all migrated `tests/audio.test.ts` and `tests/trafficAudio.test.ts` checks pass.
  - *Commit*: `refactor: switch audio system to unified worklet graph`
- **`S7`: Sound Lab (`?lab=sound`), Preview WAVs & Serial CPU Benchmark** *(Deps: `S6`)*
  - *Files*: Create `src/audio/lab.ts`, `scripts/audio/{render-previews,bench}.mjs`, `docs/audio-previews/*.wav`. Returns `?lab=sound` entry snippet for `index.html` if needed.
  - *Assertions*: Lab starts silent until click; all 9 preview WAVs render cleanly with integrated loudness `-18` to `-13 LUFS` and peak `≤ -1.0 dBTP`; idle `node scripts/audio/bench.mjs` (worst-case chase including 4-voice multi-RPM engine blend) meets `≤ 0.40 ms` median / `≤ 0.55 ms` p99 per quantum and `≤ 0.15 ms` main-thread p99.
  - *Commit*: `feat: add sound lab and offline audio previews`

---

## 7. Listening Review (`docs/audio-previews/*.wav`)

| Clip | Scenario | Questions for the Human Listener |
|---|---|---|
| `01_engines_cross_v12_v6.wav` | `22 s` — `gt3`, `one1` (cross-plane TT), `vanquish` (V12), `emira` (SC V6): idle → 1–3 WOT → lift → downshift | Do `gt3` and `one1` share cross-plane muscle yet differ sharply (NA race bark vs. twin-turbo flutter)? Does `vanquish` sing smoothly and `emira` whine clearly? |
| `02_engines_flatplane.wav` | `22 s` — `p1`, `765lt`, `w1`, `jesko`: same pull sequence | Can you tell all four flat-plane TT V8s apart blind (`765lt` Ti rasp, `p1`/`w1` hybrid scream, `jesko` lightning LST shifts)? |
| `03_engines_ev.wav` | `14 s` — `taycan` (with 2nd-gear shift) vs. `nevera` (0–400 km/h + regen) | Does `taycan` feel sporty/grounded and `nevera` menacing/wide without harsh ear fatigue? |
| `04_perspectives.wav` | `16 s` — `gt3` chase/cockpit/hood/wheel/cinema flyby + `vanquish` open-top cockpit | Does cockpit feel enclosed (`vanquish` open-air) and does the cinema flyby sell speed via Doppler? |
| `05_environments.wav` | `18 s` — `765lt` pull: open coast → rock cut → bridge (+ joints) → tunnel → exit | Do you hear left-side cliff slap, hollow bridge deck + joint thumps, and tunnel bloom with zero clicks? |
| `06_chase_rain_l5.wav` | `18 s` — Level-5 rain chase: `p1`, 2 sirens, overhead chopper, wipers, spike hit, crash | Are front/rear sirens directional, chopper overhead, blown tyre unmistakable, and crashes punchy without pumping? |
| `07_traffic_horns.wav` | `12 s` — Sedan, semi-truck (air horn + air brake), bus, motorbike pass-bys | Do vehicles sound like distinct weight classes with realistic close-pass whooshes? |
| `08_coast_weather.wav` | `18 s` — Stopped beds: golden surf+gulls, fog+foghorn, night crickets, rain+thunder | Do surf, gulls, rain, and thunder sound photographic rather than synthetic noise? |
| `09_cues_and_radio.wav` | `14 s` — Radio + `bendAhead` (`tight` left, `severe` right), speed trap, race 3-2-1-GO, shutter | Do `tight` vs. `severe` bend cues read immediately by direction/urgency and duck the radio cleanly? |

---

## 8. Risks and What Cannot Be Achieved

- **No-account recording scarcity (especially exotic multi-RPM engines)**: Freesound blocks unauthenticated original downloads; Sonniss GDC bundles are multi-GB; Wikimedia/OGA rarely contain steady-RPM dyno pulls for specific hypercars (`w1`, `jesko`, `one1`, `nevera`). *Mitigation*: Every sound and every car engine has a full worklet DSP base and fallback (`EngineRig` + world DSP); car packs may share formant-matched engine-family recordings or partial RPM bands, or omit recordings entirely so the game ships complete and realistic with synthesis alone.
- **Hybrid multi-RPM layers vs. studio dyno multi-samples**: Within `≤ 30 MB` disk (`≤ 2.1 MB` per car) and `≤ 48 MB` active decoded PCM (`≤ 16 MB` active car), recorded multi-RPM loops add genuine mechanical/exhaust grain over the physical core, though they cannot match `200+ MB` per-car studio dyno banks at every throttle angle; synthesis guarantees continuous, artifact-free harmonic authority across `0–20,000 RPM`.
- **Worklet FDN reverb vs. measured space IRs & true HRTF**: An 8-channel FDN + 6 ER taps lacks the exact irregular scatter of a real photographed tunnel IR, and pan + `0.55 ms` ITD + rear shelf cannot match personalized 360° Dolby HRTF elevation, but both run cleanly inside the `0.40 ms` quantum budget and render identically in headless tests.
- **Browser decode & suspension quirks**: AAC priming differs slightly across browsers (mitigated by post-decode loop-point measurement + `40 ms` crossfades); bulk `decodeAudioData` can spike frames (mitigated by idle-slice progressive transfer); Safari may suspend `AudioContext` on output changes (mitigated via `onstatechange` re-unlock).
- **Automated metrics cannot judge taste**: Vitest guarantees frequency accuracy, loudness, RT60, zero leaks, and CPU headroom; final realism requires a human listening to Section 7's WAV previews.
