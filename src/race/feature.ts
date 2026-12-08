/**
 * Race mode in the running game: four other drivers on a grid, the lights, the
 * race down the course to the finish gate, and the results. The road is closed
 * to traffic and police; this is the only feature with cars on it.
 */
import * as THREE from 'three';
import { createGate } from '../challenges/gate';
import { createRivalModel } from '../challenges/rivalModel';
import { carById } from '../car/catalog';
import type { CarSpec } from '../car/catalog/types';
import type { FeatureFactory } from '../game/feature';
import { collide } from '../traffic/sim/collision';
import { headroom } from '../traffic/sim/headroom';
import type { Vehicle } from '../traffic/sim/state';
import { element } from '../ui/hud';
import { roadHeading, toRoadCoords } from '../world/road';
import { FINISH, GRID, GRID_FRONT, PLAYER_SLOT } from './course';
import { bestKey, loadBest, saveBest, tuneFor, type Level, type Tune } from './level';
import { createRacePanel } from './panel';
import { asRival, gridRacer, racerStep, type Rival } from './racer';
import { currentLevel } from './session';
import { PLAYER, order, startRace, stepRace, type Race, type Runner } from './standings';
import { raceView } from './text';

/** The other drivers, fastest first: name, colour (linear RGB) and how good they are. */
const DRIVERS = [
  { name: 'Vega', paint: [0.62, 0.02, 0.01], skill: 1.03 },
  { name: 'Okafor', paint: [0.01, 0.12, 0.55], skill: 1.0 },
  { name: 'Lindqvist', paint: [0.75, 0.75, 0.72], skill: 0.98 },
  { name: 'Moreau', paint: [0.9, 0.3, 0.0], skill: 0.955 },
] as const;

const NAMES = new Map<number, string>([[PLAYER, 'You'], ...DRIVERS.map((d, i) => [i + 1, d.name] as const)]);
/** The start line, painted as a gate just ahead of the front row. */
const START_LINE = GRID_FRONT + 6;
/** How far behind a racer in its lane the self-driving car starts to hold back, m. */
const AUTOPILOT_ROOM = 40;

/** Closing speed below which a contact does not unsettle a racer, m/s, and the longest a hit does. */
const NUDGE = 7;
const MAX_STUN = 1.5;

const PLAYER_RIVAL ={ halfLength: 2.3, halfWidth: 1.0 } as const;

export const createGrandPrixFeature: FeatureFactory = async ({ loader, sky }) => {
  const sun = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z] as const;
  const [models, start, finish] = await Promise.all([
    Promise.all(DRIVERS.map((d) => createRivalModel(loader, sun, d.paint))),
    createGate('Start'),
    createGate(),
  ]);
  const panel = createRacePanel(element('hud'));
  const group = new THREE.Group();
  group.add(start.group, finish.group, ...models.map((m) => m.group));

  let spec: CarSpec | null = null;
  let racers: Vehicle[] = [];
  let tunes: Tune[] = [];
  let race: Race | null = null;
  let level: Level = currentLevel();
  /** The player has driven since the page opened: their first drive goes to the grid. */
  let begun = false;
  /** Asked for a fresh grid: `relocate` moves the car, then `reset` lines everyone up. */
  let wanted = false;
  let lining = false;
  let cancelled: string | null = null;
  let best: number | null = null;
  let newBest = false;
  let crash = 0;
  let prevCount: number | null = null;
  let prevPhase: Race['phase'] | null = null;
  let playerS = 0;
  let playerU = 0;
  let playerV = 0;

  const playerRival = (): Rival => ({ s: playerS, u: playerU, v: playerV, ...PLAYER_RIVAL });
  const runners = (s: number, field: readonly Vehicle[]): Runner[] =>
    [{ id: PLAYER, s }, ...field.map((r) => ({ id: r.id, s: r.s }))];

  function lineUp(): void {
    // The car's figures arrive with the first frame; until then, try again.
    const figures = spec;
    if (!figures) {
      wanted = true;
      return;
    }
    level = currentLevel();
    racers = GRID.map((slot, i) => gridRacer(i + 1, i, slot.s, slot.u));
    tunes = DRIVERS.map((d) => tuneFor(level, figures, d.skill));
    race = startRace();
    cancelled = null;
    newBest = false;
    best = loadBest()[bestKey(level, figures.id)] ?? null;
  }

  function stop(reason: string): void {
    race = null;
    racers = [];
    cancelled = reason;
  }

  function finished(time: number): void {
    if (!spec) return;
    const key = bestKey(level, spec.id);
    newBest = saveBest(key, time);
    best = loadBest()[key] ?? time;
  }

  return {
    group,
    carChanged() {
      if (race) wanted = true;
    },
    interact() {
      if (race?.phase !== 'countdown') wanted = true;
    },
    relocate() {
      if (!wanted) return null;
      wanted = false;
      lining = true;
      return PLAYER_SLOT.s;
    },
    reset() {
      if (!lining) return;
      lining = false;
      lineUp();
    },
    steer(_car, controls) {
      // Held on the handbrake until the green light (the brake pedal at rest selects reverse).
      return race?.phase === 'countdown' ? { ...controls, throttle: 0, brake: 0, handbrake: true } : controls;
    },
    update(frame) {
      const { dt, car } = frame;
      if (spec?.id !== frame.carId) spec = carById(frame.carId).spec;
      const at = toRoadCoords(car.x, car.z);
      // Where the player was last frame, so the step can see them cross the line.
      const wasS = playerS;
      playerS = at.s;
      playerU = at.u;
      playerV = frame.speed * Math.sign(Math.cos(car.heading - roadHeading(at.s)) || 1);
      if (frame.selfDriving) {
        if (race && race.phase !== 'finished') stop('The car took the wheel');
      } else if (!begun) {
        begun = true;
        wanted = true;
      }
      if (race && currentLevel() !== level && race.phase !== 'finished') wanted = true;

      if (race && dt > 0) {
        const before = runners(wasS, racers);
        const sinceGo = race.phase === 'countdown' ? -race.count : race.time;
        const field = racers.map(asRival);
        const player = playerRival();
        racers = racers.map((r, i) => racerStep(r, [player, ...field.filter((_, j) => j !== i)], tunes[i]!, {
          dt, sinceGo, playerLead: playerS - r.s, finished: r.s >= FINISH,
        }));
        const was = race.phase;
        race = stepRace(race, dt, before, runners(playerS, racers));
        if (was === 'racing' && race.phase === 'finished') {
          const mine = race.finishers.find((f) => f.id === PLAYER)!;
          const place = race.finishers.findIndex((f) => f.id === PLAYER) + 1;
          finished(mine.time);
          frame.audio?.event({ type: 'race', cue: place === 1 ? 'win' : 'lose' });
        }
      }

      if (race?.phase === 'countdown') {
        const count = Math.ceil(race.count - 1e-6);
        if (count >= 1 && count !== prevCount) frame.audio?.event({ type: 'race', cue: 'beep' });
        prevCount = count;
      } else if (race?.phase === 'racing' && prevPhase === 'countdown') {
        frame.audio?.event({ type: 'race', cue: 'go' });
        prevCount = null;
      }
      prevPhase = race?.phase ?? null;
      if (crash > 0) {
        frame.audio?.event({ type: 'vehicleCrash', speed: crash, heavy: crash >= 12, glass: crash >= 14 });
        crash = 0;
      }

      const showing = race !== null;
      start.show(showing ? START_LINE : null, frame.originS);
      finish.show(showing ? FINISH : null, frame.originS);
      models.forEach((model, i) => model.update(racers[i] ?? null, {
        originS: frame.originS, time: frame.time, dt, camera: frame.camera, waiting: false, marked: false,
      }));
      panel.show(raceView({
        race, order: race ? order(race, runners(playerS, racers)) : [], names: NAMES, playerS, level,
        units: frame.units, cancelled, best, newBest,
      }));
    },
    collide(car, _dt, own) {
      let current = car;
      let impact = 0;
      racers = racers.map((r) => {
        const hit = collide(own, current, r);
        if (!hit) return r;
        current = hit.player;
        impact = Math.max(impact, hit.closing > 1.2 ? hit.closing : 0);
        // A racing driver shrugs off a nudge and gathers up quickly after a real hit.
        const stun = hit.closing < NUDGE ? 0 : Math.min(hit.vehicle.stun, MAX_STUN);
        return { ...hit.vehicle, stun };
      });
      if (current === car) return null;
      crash = Math.max(crash, impact);
      return { car: current, impact };
    },
    autopilotLimit(car) {
      const { s, u } = toRoadCoords(car.x, car.z);
      let limit: number | null = null;
      for (const r of racers) {
        const gap = r.s - s;
        if (gap > 0 && gap < AUTOPILOT_ROOM && Math.abs(r.u - u) < 2.4) limit = Math.min(limit ?? Infinity, Math.max(0, r.v - 1));
      }
      return limit;
    },
    vehicles: () => racers,
    headroom: (x, z) => headroom(racers, x, z),
    mapMarkers: () => racers.map((r) => ({ s: r.s, u: r.u, dir: 1 as const, kind: 'rival' as const })),
  };
};
