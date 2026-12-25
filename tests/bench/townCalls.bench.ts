/**
 * A robot officer working the calls of a shift, headless: how long each kind of suspect lasts.
 * Run: npx vitest run --config tests/bench/vitest.config.mts townCalls
 * DETAIL=1 lists every chase, TRACE=5 follows it every 5 seconds.
 * SEEDS and FIRST choose the seeds, LEVEL the player's rank, LIMIT the seconds before it gives up.
 */
import { it, vi } from 'vitest';
import { PATROL } from '../../src/car/catalog/patrol';
import { NO_CONTROLS, speedOf, stepCar, type CarState } from '../../src/car/physics';
import { clamp, wrapAngle } from '../../src/core/math';
import { randomStream } from '../../src/core/noise';
import { STEP } from '../../src/game/simulation';
import { OFFENDERS } from '../../src/patrol/calls';
import { seasoned } from '../../src/patrol/career';
import { createPursuit, OPENING } from '../../src/patrol/pursuit';
import { asTraffic } from '../../src/patrol/roadside';
import { nearestRoad, TOWN_GROUND } from '../../src/patrol/town/ground';
import { PROFILES, town } from '../../src/patrol/town/layout';
import { signalClock } from '../../src/patrol/town/signals';
import { backTo, carAt, onRoad, openings } from '../../src/patrol/town/spots';
import { createTownTraffic } from '../../src/patrol/town/traffic';

vi.mock('../../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

const SEEDS = Number(process.env.SEEDS ?? 10);
const FIRST = Number(process.env.FIRST ?? 1);
const LEVEL = Number(process.env.LEVEL ?? 0);
const LIMIT = Number(process.env.LIMIT ?? 300);
const settings = { spec: PATROL.spec, assist: 'full', transmission: 'auto', ground: TOWN_GROUND } as const;

/** Follows the suspect's own track, then goes for the rear quarter; backs out when wedged. */
function officer() {
  let trail: [number, number][] = [];
  let stuck = 0, back = 0, jam = 0;
  let mark = { x: 0, z: 0 };
  return (car: CarState, p: ReturnType<typeof createPursuit>) => {
    const s = p.suspect;
    const speed = speedOf(car), theirs = speedOf(s);
    const gap = Math.hypot(s.x - car.x, s.z - car.z);
    const last = trail.at(-1);
    if (!last || Math.hypot(last[0] - s.x, last[1] - s.z) > 4) trail = [...trail, [s.x, s.z]];
    let aim: [number, number] = [s.x, s.z];
    if (gap > 22 && !p.disabled) {
      const look = 9 + speed * 0.55;
      while (trail.length > 1 && (Math.hypot(trail[0]![0] - car.x, trail[0]![1] - car.z) < look
        || (trail[0]![0] - car.x) * Math.sin(car.heading) - (trail[0]![1] - car.z) * Math.cos(car.heading) < 0)) trail = trail.slice(1);
      aim = trail[0]!;
    } else if (theirs > 8) aim = [s.x - Math.sin(s.heading) * 1.6, s.z + Math.cos(s.heading) * 1.6];
    const err = wrapAngle(Math.atan2(aim[0] - car.x, car.z - aim[1]) - car.heading);
    const curve = 2 * Math.sin(err) / Math.max(5, Math.hypot(aim[0] - car.x, aim[1] - car.z));
    let want = Math.min(62, Math.sqrt(8.5 / Math.max(0.0008, Math.abs(curve))));
    if (p.disabled || p.contained || theirs < 2) want = gap < 6.4 ? 0 : Math.min(want, 2 + (gap - 5) * 0.55);
    else if (gap < 60) want = Math.min(want, theirs + 3 + gap * 0.25);
    const steer = clamp(curve * (18 + speed * 1.1), -1, 1);
    stuck = speed < 1 && want > 3 ? stuck + STEP : 0;
    // Rocking to and fro on one spot counts as jammed too.
    if (gap < 30 || Math.hypot(car.x - mark.x, car.z - mark.z) > 12) { mark = { x: car.x, z: car.z }; jam = 0; }
    jam += STEP;
    if (jam > 7) {
      jam = stuck = back = 0;
      trail = [];
      return null;
    }
    if (stuck > 1.6) { back = 1.8; stuck = 0; }
    if (back > 0) {
      back -= STEP;
      return { ...NO_CONTROLS, brake: 1, steer: -Math.sign(steer || 1) };
    }
    return {
      ...NO_CONTROLS, steer, throttle: clamp((want - speed) * 0.4, 0, 1),
      brake: clamp((speed - want) * 0.25 - 0.1, 0, 1) + (want === 0 && speed < 2 ? 0.35 : 0),
    };
  };
}

it.each(OFFENDERS.map((o) => [o.id, o] as const))('%s', (id, offender) => {
  const call = seasoned(offender, LEVEL);
  const runs: { seed: number; end: string; seconds: number; pits: number; bursts: number; resets: number; worn: number }[] = [];
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
    signalClock.time = 0;
    const random = randomStream(seed);
    const spots = openings();
    const { road, s, dir } = spots[Math.floor(random() * spots.length)]!;
    const lane = PROFILES[road.cls].lanes[0]!;
    let car = carAt(PATROL.spec, onRoad(road, s, dir, lane), OPENING.cruiser);
    const traffic = createTownTraffic(seed, 'light');
    const p = createPursuit(traffic, carAt(call.spec, onRoad(road, s + dir * 55, dir, lane), OPENING.cruiser), seed, call.spec, call.cruise, call);
    const drive = officer();
    let next = 0, resets = 0, bursts = 0, traced = 0;
    while (!p.outcome && p.elapsed < LIMIT) {
      const controls = drive(car, p);
      if (controls) car = stepCar(car, controls, settings, STEP).car;
      else {
        const hit = nearestRoad(car.x, car.z, 400)!;
        car = carAt(PATROL.spec, backTo(town().roads[hit.road]!, hit.s, car, p.suspect));
        traffic.clearAround(car);
        resets++;
      }
      if (process.env.GEAR !== '0' && (next -= STEP) < 0 && speedOf(p.suspect) > 15) {
        next = 3;
        p.call(p.gear.wait.spikes <= 0 ? 'spikes' : 'roadblock');
      }
      traffic.others = [asTraffic(p.suspect)];
      car = traffic.step(car, STEP, PATROL.spec)?.car ?? car;
      car = p.step(car, PATROL.spec, STEP)?.car ?? car;
      car = p.gear.touch(car, PATROL.spec)?.car ?? car;
      if (p.gear.burst) bursts++;
      if (process.env.TRACE && p.elapsed >= traced) {
        traced += Number(process.env.TRACE);
        const t = p.suspect;
        console.info(`${p.elapsed.toFixed(0)}s cop ${car.x.toFixed(0)},${car.z.toFixed(0)} ${speedOf(car).toFixed(0)} m/s  suspect ${t.x.toFixed(0)},${t.z.toFixed(0)} ${speedOf(t).toFixed(0)} m/s${t.flat ? ' flat' : ''}`
          + `  gap ${Math.hypot(t.x - car.x, t.z - car.z).toFixed(0)}  worn ${p.wreckage.toFixed(2)}  ${t && nearestRoad(car.x, car.z, 400)?.distance.toFixed(0)} m off`);
      }
    }
    runs.push({ seed, end: p.outcome ?? 'unfinished', seconds: Math.round(p.elapsed), pits: p.pits, bursts, resets, worn: +p.wreckage.toFixed(2) });
  }
  const times = runs.map((r) => r.seconds).sort((a, b) => a - b);
  const at = (q: number) => times[Math.min(times.length - 1, Math.floor(q * times.length))];
  const count = (end: string) => runs.filter((r) => r.end === end).length;
  console.info(`${id.padEnd(9)} median ${at(0.5)} s  90% ${at(0.9)} s  longest ${times.at(-1)} s  caught ${count('caught')}  escaped ${count('escaped')}  unfinished ${count('unfinished')}`
    + (process.env.DETAIL ? `\n${runs.map((r) => JSON.stringify(r)).join('\n')}` : ''));
});
