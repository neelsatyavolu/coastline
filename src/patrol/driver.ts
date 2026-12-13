/** The fleeing driver only touches the controls. Contact and recovery use the same tyres as the player. */
import { autopilot } from '../car/autopilot';
import { SUPRA } from '../car/catalog/supra';
import { driveStyle } from '../car/driveStyle';
import { NO_CONTROLS, speedOf, stepCar, type CarState } from '../car/physics';
import { smoothstep, wrapAngle } from '../core/math';
import { VEHICLES } from '../traffic/specs';
import { nearestLane } from '../traffic/sim/lanes';
import { createOvertaker, inPath, lookRange, speedBehind } from '../traffic/sim/overtake';
import { halfLength, type Vehicle } from '../traffic/sim/state';
import { playerOn } from '../traffic/sim/traffic';
import { LANE_CENTRE, roadHeading, toRoadCoords } from '../world/road';

const settings = { spec: SUPRA.spec, transmission: 'auto', assist: 'off' } as const;
const style = { ...driveStyle('madmax'), cruise: 51, pedal: 0.72, braking: 5, cornering: 1.08, trafficBraking: 6 };

const coupe = VEHICLES.findIndex((v) => v.id === 'coupe');
const sedan = VEHICLES.findIndex((v) => v.id === 'sedan');

/** A proxy for other drivers' sight lines, the road strip and spatial engine audio. */
export function asTraffic(car: CarState, kind = coupe): Vehicle {
  const { s, u } = toRoadCoords(car.x, car.z);
  const yaw = car.heading - roadHeading(s);
  return {
    id: -1, kind, s, u, yaw, yawRate: car.yawRate, lane: nearestLane(u, 1), dir: 1,
    v: car.vf * Math.cos(yaw) - car.vr * Math.sin(yaw), vu: car.vf * Math.sin(yaw) + car.vr * Math.cos(yaw),
    accel: car.accelForward, paint: 0, plate: 0, cruise: style.cruise, bias: 0, stun: 0, held: 0, wheel: 0, since: 0,
  };
}

export function createDriver() {
  const overtaker = createOvertaker();
  let stunned = 0;
  let spun = false;

  function hit(speed: number): void {
    if (speed < 10) return;
    stunned = Math.max(stunned, Math.min(6, 3 + speed * 0.12));
    overtaker.reset();
  }

  function drive(car: CarState, cop: CarState, traffic: readonly Vehicle[], dt: number) {
    const me = playerOn(car, SUPRA.spec);
    const speed = speedOf(car);
    const angle = Math.abs(wrapAngle(car.heading - roadHeading(me.s)));
    if (!spun && angle > 1.1 && speed > 5) {
      spun = true;
      stunned = Math.max(stunned, 5);
      overtaker.reset();
    }
    if (angle < 0.5) spun = false;
    // Ease off the brake at a stop so the automatic box won't select reverse.
    if (stunned > 0) return { ...NO_CONTROLS, brake: Math.abs(car.vf) > 1 ? 1 : 0.35 };

    const police = playerOn(cop);
    const gap = me.s - police.s;
    // When the cruiser gets in front, look for a route around it too.
    const seen = gap < 0 && gap > -lookRange(speed) ? traffic.concat(asTraffic(cop, sedan)) : traffic;
    const plan = overtaker.plan(me, seen, style, dt);
    let lane = plan?.u ?? LANE_CENTRE;
    // Swerve away from the cruiser at the rear quarter, unless that would cut into traffic.
    const across = lane - police.u;
    if (!plan && gap > -6 && gap < 15 && Math.abs(across) > 0.5 && Math.abs(across) < 4) {
      const evade = lane + Math.sign(across) * 1.15;
      if (!traffic.some((v) => Math.abs(v.s - me.s) < 45 && inPath(v, evade))) lane = evade;
    }
    const pressure = 1 - smoothstep(35, 125, Math.abs(gap));
    let limit = Math.min(plan?.limit ?? Infinity, style.cruise - 10 * (1 - pressure));
    for (const v of seen) {
      const ahead = v.s - me.s;
      if (ahead <= 0 || ahead > lookRange(speed) || (lane < 0 && v.dir < 0)) continue;
      if (!inPath(v, lane) && !inPath(v, me.u)) continue;
      limit = Math.min(limit, speedBehind(ahead - halfLength(v) - me.halfLength, v.v * v.dir, speed, style));
    }
    return autopilot(SUPRA.spec, car, limit, lane, style);
  }

  function step(car: CarState, cop: CarState, traffic: readonly Vehicle[], dt: number) {
    const controls = drive(car, cop, traffic, dt);
    // Leave time to regroup after the car has actually stopped, even on a wet road.
    if (stunned > 3 || speedOf(car) < 2) stunned = Math.max(0, stunned - dt);
    const result = stepCar(car, controls, settings, dt);
    hit(result.telemetry.impact);
    return result;
  }

  return { step, hit };
}
