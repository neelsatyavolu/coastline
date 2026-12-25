/**
 * A fleeing driver on the coast highway. It only touches the controls: contact and
 * recovery use the same tyres as the player. Same interface as the town driver.
 */
import { autopilot } from '../car/autopilot';
import type { CarSpec } from '../car/catalog/types';
import { driveStyle } from '../car/driveStyle';
import { NO_CONTROLS, speedOf, stepCar, type CarState } from '../car/physics';
import { smoothstep, wrapAngle } from '../core/math';
import { createOvertaker, inPath, lookRange, speedBehind } from '../traffic/sim/overtake';
import { nearestLane } from '../traffic/sim/lanes';
import { halfLength, type Vehicle } from '../traffic/sim/state';
import { playerOn } from '../traffic/sim/traffic';
import { LANE_CENTRE, roadHeading } from '../world/road';
import { CHARGER_PACE, type Pace, pursuitAccel, pursuitPedal } from './pace';
import { catchSlide } from './recover';
import { asTraffic } from './roadside';

/** Share of the standard sideways acceleration it takes the coast road's bends at. */
const CORNERING = 1.25;
/** Lead over the cruiser past which it starts to ease off, metres, and the most it gives up, m/s. */
const LEAD = 150;
const EASE_OFF = 6;
/** Seconds stability control stays overwhelmed after a contact. */
const SHAKEN = 3;

export function createHighwayDriver(spec: CarSpec, cruise: number) {
  // Stability control keeps a lane change at speed from swinging across the centre line.
  // A knock overwhelms it for a while, so a PIT still turns the car.
  const steady = { spec, transmission: 'auto', assist: 'sport' } as const;
  const loose = { ...steady, assist: 'off' } as const;
  let shaken = 0;
  const overtaker = createOvertaker();
  let pace = CHARGER_PACE;
  let stunned = 0;
  let spun = false;
  // The planner starts from the lane the car is really in: a lit-up car may be in any of them.
  let u: number | null = null;
  const restart = () => overtaker.reset(u === null ? undefined : nearestLane(u, 1));
  // The cruise was set against the Charger; a quicker cruiser brings it up, short of this car's own top speed.
  const style = () => ({
    ...driveStyle('madmax'), braking: 5, cornering: CORNERING, trafficBraking: 6, squeeze: Infinity, berth: 0.5,
    cruise: Math.max(cruise, Math.min(cruise * pace.speed, spec.topSpeed * 0.97)),
  });

  function hit(speed: number): void {
    if (speed > 0) shaken = SHAKEN;
    if (speed < 10) return;
    stunned = Math.max(stunned, Math.min(6, 3 + speed * 0.12));
    restart();
  }

  function drive(car: CarState, cop: CarState, traffic: readonly Vehicle[], dt: number) {
    const me = playerOn(car, spec);
    if (u === null) {
      u = me.u;
      restart();
    }
    u = me.u;
    const speed = speedOf(car);
    const angle = Math.abs(wrapAngle(car.heading - roadHeading(me.s)));
    if (!spun && angle > 1.1 && speed > 5) {
      spun = true;
      stunned = Math.max(stunned, 5);
      restart();
    }
    if (angle < 0.5) spun = false;
    // Ease off the brake at a stop so the automatic box won't select reverse.
    if (stunned > 0) return { ...NO_CONTROLS, brake: Math.abs(car.vf) > 1 ? 1 : 0.35 };
    // A practised driver catches a slide, from a PIT or lifting at speed, rather than spinning.
    const save = catchSlide(spec, car);
    if (save) return save;

    const base = style();
    // Plan a pass across the line on what this car can actually pull at this speed, not a supercar's 8 m/s².
    const drive = base.oncoming
      ? { ...base, oncoming: { ...base.oncoming, accel: Math.max(0.3, Math.min(base.oncoming.accel, pursuitAccel(spec, speed, pace))) } }
      : base;
    const police = playerOn(cop);
    const gap = me.s - police.s;
    // When the cruiser gets in front, look for a route around it too.
    const seen = gap < 0 && gap > -lookRange(speed) ? traffic.concat(asTraffic(cop)) : traffic;
    const plan = overtaker.plan(me, seen, drive, dt);
    let lane = plan?.u ?? LANE_CENTRE;
    // Swerve away from the cruiser at the rear quarter, unless that would cut into traffic.
    const across = lane - police.u;
    if (!plan && gap > -6 && gap < 15 && Math.abs(across) > 0.5 && Math.abs(across) < 4) {
      const evade = lane + Math.sign(across) * 1.15;
      if (!traffic.some((v) => Math.abs(v.s - me.s) < 45 && inPath(v, evade))) lane = evade;
    }
    // Well clear of the cruiser it eases off a little, so a chase stays a chase.
    const pressure = 1 - smoothstep(LEAD, LEAD * 2, Math.abs(gap));
    let limit = Math.min(plan?.limit ?? Infinity, drive.cruise - EASE_OFF * (1 - pressure));
    for (const v of seen) {
      const ahead = v.s - me.s;
      if (ahead <= 0 || ahead > lookRange(speed) || (lane < 0 && v.dir < 0)) continue;
      const towards = inPath(v, lane);
      if (!towards && !inPath(v, me.u)) continue;
      const gap = ahead - halfLength(v) - me.halfLength;
      // Steering out from behind something stopped needs the car to roll.
      limit = Math.min(limit, Math.max(speedBehind(gap, v.v * v.dir, speed, drive), !towards && gap > 3 ? 4 : 0));
    }
    const controls = autopilot(spec, car, limit, lane, drive);
    return { ...controls, throttle: Math.min(controls.throttle, pursuitPedal(spec, car, pace)) };
  }

  function step(car: CarState, cop: CarState, traffic: readonly Vehicle[], dt: number, stopped = false) {
    const controls = stopped ? { ...NO_CONTROLS, brake: Math.abs(car.vf) > 1 ? 0.6 : 0.35 } : drive(car, cop, traffic, dt);
    // Leave time to regroup after the car has actually stopped, even on a wet road.
    if (stunned > 3 || speedOf(car) < 2) stunned = Math.max(0, stunned - dt);
    shaken = Math.max(0, shaken - dt);
    const result = stepCar(car, controls, shaken > 0 ? loose : steady, dt);
    hit(result.telemetry.impact);
    return result;
  }

  return {
    step, hit,
    /** No junctions to block on a highway: the suspect is stopped by disabling it. */
    contained: false,
    branch: null as 'left' | 'right' | 'straight' | null,
    pace(next: Pace) { pace = next; },
  };
}
