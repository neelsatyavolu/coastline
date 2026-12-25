/**
 * Headless highway chases: a car lit up from the shoulder, chased by a cruiser on autopilot.
 * Run: npx vitest run --config tests/bench/vitest.config.mts highway
 */
import { it } from 'vitest';
import { PATROL } from '../../src/car/catalog/patrol';
import { SUPRA } from '../../src/car/catalog/supra';
import { autopilot } from '../../src/car/autopilot';
import { driveStyle } from '../../src/car/driveStyle';
import { LANE_CENTRE } from '../../src/world/road';
import { speedOf, stepCar } from '../../src/car/physics';
import { STEP } from '../../src/game/simulation';
import { createPursuit, OPENING, PATROL_START, rolling } from '../../src/patrol/pursuit';
import { asTraffic, lightUp, park, radarCars } from '../../src/patrol/roadside';
import { createTraffic } from '../../src/traffic/sim/traffic';
import { worldX } from '../../src/traffic/sim/state';
import { toRoadCoords } from '../../src/world/road';
import { report, tally } from './metrics';

const { spec } = PATROL;
const hidden = () => true;
const SEEDS = Number(process.env.SEEDS ?? 10);
const SECONDS = Number(process.env.DURATION ?? 60);

it.each(['light', 'busy'] as const)('highway chase, %s traffic', (level) => {
  const runs = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const traffic = createTraffic(hidden, seed, level);
    const parker = park();
    let target, cruise = 0, start, body = SUPRA.spec;
    if (process.env.SUPRA) {
      start = rolling(SUPRA.spec, PATROL_START + OPENING.lead, OPENING.suspect);
    } else {
      traffic.watching = true;
      let picked;
      for (let i = 0; i < 60 / STEP && !picked; i++) {
        traffic.step(parker, STEP, spec);
        picked = radarCars(traffic.vehicles, parker)[0];
      }
      if (!picked) throw new Error('No car passed the radar');
      const source = traffic.take(picked.id)!;
      target = lightUp(source, seed);
      traffic.watching = false;
      start = target.start; cruise = target.cruise; body = target.spec;
    }
    const t = tally();
    let headOn = 0;
    const contact = traffic.contact.bind(traffic);
    traffic.contact = (car, b, pit) => {
      const hit = contact(car, b, pit);
      if (hit && b === body) {
        t.contact(hit.impact);
        const gap = (v: { s: number; u: number }) => Math.hypot(worldX(v) - car.x, -v.s - car.z);
        const nearest = [...traffic.vehicles].sort((a, c) => gap(a) - gap(c))[0];
        if (hit.impact > 2 && nearest && nearest.dir < 0) headOn++;
      }
      return hit;
    };
    let cop = process.env.SUPRA ? rolling(spec, PATROL_START, OPENING.cruiser) : parker;
    const pursuit = target ? createPursuit(traffic, start, seed, body, cruise) : createPursuit(traffic, start, seed);
    let passes = 0;
    const ahead = new Set<number>();
    let topSpeed = 0;
    for (let i = 0; i < SECONDS / STEP; i++) {
      const me = toRoadCoords(pursuit.suspect.x, pursuit.suspect.z);
      const gap = me.s - toRoadCoords(cop.x, cop.z).s;
      // A committed driver: closes to 40 m and holds it, cornering hard.
      const pace = Math.min(Math.max(25, speedOf(pursuit.suspect) + (gap - 40) * 0.5),
        Math.sqrt(Math.max(0, speedOf(pursuit.suspect)) ** 2 + 2 * 6 * Math.max(0, gap - 14)));
      cop = stepCar(cop, autopilot(spec, cop, pace, LANE_CENTRE, driveStyle('madmax')), { spec, assist: 'full', transmission: 'auto' }, STEP).car;
      pursuit.step(cop, spec, STEP, false);
      traffic.others = [asTraffic(pursuit.suspect)];
      cop = traffic.step(cop, STEP, spec)?.car ?? cop;
      const speed = speedOf(pursuit.suspect);
      topSpeed = Math.max(topSpeed, speed);
      t.step(speed, STEP, pursuit.telemetry?.impact ?? 0);
      // Same-direction cars that went from ahead of the suspect to behind it.
      for (const v of traffic.vehicles) {
        if (v.dir < 0) continue;
        const d = v.s - me.s;
        if (d > 0 && d < 60) ahead.add(v.id);
        else if (d < -8 && ahead.delete(v.id)) passes++;
      }
    }
    t.extra.passes = passes;
    t.extra.headOn = headOn;
    t.extra.top = topSpeed / 0.44704;
    t.extra.gap = toRoadCoords(pursuit.suspect.x, pursuit.suspect.z).s - toRoadCoords(cop.x, cop.z).s;
    runs.push(t.done(seed, pursuit.wreckage));
  }
  report(`highway ${level}${process.env.SUPRA ? ' supra' : ''}`, runs);
});
