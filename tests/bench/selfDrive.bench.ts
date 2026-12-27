/**
 * Headless self-driving on the coast road: how often it stops or crawls, what it touches and how well it holds its line.
 * Run: SEEDS=6 STYLES=madmax LEVELS=busy npx vitest run --config tests/bench/vitest.config.mts selfDrive
 */
import { it } from 'vitest';
import { CARS as GARAGE, carById } from '../../src/car/catalog';
import { DRIVE_STYLES } from '../../src/car/driveStyle';
import { speedOf } from '../../src/car/physics';
import { createSimulation } from '../../src/game/simulation';
import { createSelfDriver } from '../../src/traffic/sim/selfDriver';
import { createTraffic, playerOn } from '../../src/traffic/sim/traffic';
import { surfaceGrip } from '../../src/world/conditions/grip';
import type { AutopilotPass } from '../../src/game/autopilotPass';
import { roadCurvature } from '../../src/world/road';
import type { TrafficLevel } from '../../src/traffic/sim/state';

const NO_KEYS = { steer: 0, throttle: 0, brake: 0, handbrake: false, shiftUp: false, shiftDown: false };
const SEEDS = Number(process.env.SEEDS ?? 6);
const FIRST = Number(process.env.FIRST ?? 1);
const SECONDS = Number(process.env.DURATION ?? 180);
const STYLES = (process.env.STYLES ?? 'standard,hurry,madmax').split(',');
surfaceGrip.value = Number(process.env.GRIP ?? 1);
const TRACE = process.env.TRACE?.split(',').map(Number);
const LEVELS = (process.env.LEVELS ?? 'light,busy').split(',') as TrafficLevel[];
const CARS = (process.env.CARS ?? GARAGE[0]!.spec.id).split(',');

it.each(CARS.flatMap((car) => STYLES.flatMap((style) => LEVELS.map((level) => ({ car, style, level })))))('$car $style $level', ({ car: carId, style: id, level }) => {
  const { spec } = carById(carId);
  const style = DRIVE_STYLES.find((s) => s.id === id)!;
  const worstMs: number[] = [];
  const total = { mph: 0, stops: 0, crawl: 0, slow: 0, brakes: 0, hits: 0, hard: 0, walls: 0, recovered: 0, planMs: 0 };
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
    const traffic = createTraffic(() => true, seed, level === 'off' ? 'light' : level);
    if (level === 'off') traffic.place([]);
    const driver = createSelfDriver();
    const start = 3000 + seed * 7919;
    let latest: AutopilotPass | null = null;
    let touched = 0, walls = 0, clock = 0, last = -9;
    const log: string[] = [];
    const simulation = createSimulation(start, [{
      autopilotLimit: (c, s, lane) => traffic.limit(c, s, lane),
      autopilotPass: (c, s, dt) => {
        const t = performance.now();
        const plan = driver.plan(c, spec, traffic.vehicles, [], s, dt);
        latest = plan;
        const took = performance.now() - t;
        total.planMs += took;
        if (clock > 5) worstMs.push(took);
        return plan;
      },
      collide: (c, dt) => {
        const hit = traffic.step(c, dt, spec, style.push);
        clock += dt;
        if (hit && clock - last > 1) {
          touched++;
          const v = traffic.vehicles.find((o) => o.id === hit.id)!;
          const me = playerOn(c, spec);
          if (hit.impact > 5) total.hard++;
          log.push(`t${clock.toFixed(0)} hit ${hit.impact.toFixed(1)} dir${v.dir} me u${me.u.toFixed(1)} v${me.vs.toFixed(0)} | u${v.u.toFixed(1)} v${v.v.toFixed(0)} lane${v.lane} held${v.held.toFixed(0)}`);
        }
        if (hit) last = clock;
        return hit;
      },
    }]);
    let stopped = true, slow = 0, crawl = 0, stops = 0, brakes = 0, braking = false, before = 0;
    for (let frame = 0; frame < SECONDS * 60; frame++) {
      const events = simulation.advance(1 / 60, NO_KEYS, { spec, assist: 'full', transmission: 'auto' }, true, style);
      const v = speedOf(simulation.view);
      if (TRACE && seed === TRACE[0] && frame % 6 === 0 && frame / 60 > TRACE[1]! && frame / 60 < TRACE[2]!) {
        const me = playerOn(simulation.view, spec), d = (latest as AutopilotPass | null)?.drive;
        console.log(`# ${(frame / 60).toFixed(1)} s${me.s.toFixed(0)} u${me.u.toFixed(2)} v${v.toFixed(0)} R${(1 / roadCurvature(me.s)).toFixed(0)} thr${d?.throttle.toFixed(1)} br${d?.brake.toFixed(1)} line ${d ? [0, 5, 10, 20, 40, 80].map((x) => d.line(me.s + x).toFixed(1)).join(' ') : '-'} | ${traffic.vehicles.filter((o) => Math.abs(o.s - me.s) < 90).map((o) => `${o.id}k${o.kind}@${(o.s - me.s).toFixed(0)}:${o.u.toFixed(1)}${o.dir > 0 ? '+' : '-'}${o.v.toFixed(0)}h${o.held.toFixed(0)}`).join(' ')}`);
      }
      if (events.impact > 0.5) { walls++; log.push(`t${(frame / 60).toFixed(0)} wall ${events.impact.toFixed(1)} v${v.toFixed(0)}`); }
      if (events.recovered) total.recovered++;
      if (frame < 600) { before = v; continue; }
      if (v < 3 && !stopped) { stops++; stopped = true; log.push(`t${(frame / 60).toFixed(0)} stop`); }
      if (v > 8) stopped = false;
      if (v < 12) crawl++;
      if (v < style.cruise * 0.5) slow++;
      const hard = (before - v) * 60 > 3;
      if (hard && !braking) brakes++;
      braking = hard;
      before = v;
    }
    const frames = SECONDS * 60 - 600;
    const mph = simulation.distance / SECONDS / 0.44704;
    total.mph += mph; total.stops += stops; total.crawl += crawl / frames; total.slow += slow / frames;
    total.brakes += brakes; total.hits += touched; total.walls += walls;
    if (process.env.DETAIL) console.log(`  seed ${seed}: ${mph.toFixed(0)} mph stops ${stops} crawl ${(100 * crawl / frames).toFixed(0)}% hits ${touched} walls ${walls}\n    ${log.join('\n    ')}`);
  }
  const minutes = (SEEDS * SECONDS) / 60;
  console.log(`${carId} ${id} ${level}: ${(total.mph / SEEDS).toFixed(0)} mph | per min: stops ${(total.stops / minutes).toFixed(2)}, hard brakes ${(total.brakes / minutes).toFixed(1)}, hits ${(total.hits / minutes).toFixed(2)} (${(total.hard / minutes).toFixed(2)} hard), walls ${(total.walls / minutes).toFixed(2)} | under 12 m/s ${(100 * total.crawl / SEEDS).toFixed(1)}%, under half pace ${(100 * total.slow / SEEDS).toFixed(1)}% | recovered ${total.recovered} | plan ${(total.planMs / (SEEDS * SECONDS)).toFixed(2)} ms/s, 99.9th ${worstMs.sort((a, b) => a - b)[Math.floor(worstMs.length * 0.999)]!.toFixed(2)} ms, worst ${worstMs[worstMs.length - 1]!.toFixed(1)}`);
});
