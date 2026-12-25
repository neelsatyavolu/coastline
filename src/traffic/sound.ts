/** Turns the vehicles around the camera into spatialised TrafficAudioVoice objects and pass-by whooshes. */
import type { TrafficAudioVoice } from '../audio/types';
import { curvedRoadVelocity, MAX_TRAFFIC_VOICES, trafficKindFromSpec } from '../audio/world/trafficDsp';
import { clamp, clamp01 } from '../core/math';
import { patrolRoad } from '../world/roadProfile';
import { roadY } from '../world/road';
import { specOf, type EngineKind } from './specs';
import { halfWidth, worldX, type Vehicle } from './sim/state';

const SOUND = 343;
const HEARD = 150;

export interface Listener {
  /** World position (`z = -s`). */
  readonly x: number;
  readonly z: number;
  /** Unit vector to the listener's right. */
  readonly rightX: number;
  readonly rightZ: number;
  /** World velocity. */
  readonly vx: number;
  readonly vz: number;
  /** 1 inside the cabin. */
  readonly interior: number;
}

/** The player's car, for judging passes and near misses. */
export interface Mover {
  readonly s: number;
  readonly u: number;
  readonly vs: number;
  readonly halfWidth: number;
}

export interface Whooshed {
  readonly strength: number;
  readonly pan: number;
}

export interface Soundtrack {
  readonly voices: readonly TrafficAudioVoice[];
  readonly whoosh: Whooshed | null;
}

const IDLE: Record<EngineKind, readonly [number, number, number]> = {
  // Idle rpm, rpm gained through a gear, firings per revolution.
  four: [1100, 2300, 2], eight: [800, 1900, 4], diesel: [850, 1500, 2], bike: [2600, 5200, 2], sports: [1500, 3800, 4],
};

/** Firing frequency of a vehicle at its speed, climbing through the gears. */
export function firingRate(engine: EngineKind, speed: number): number {
  const [idle, span, firings] = IDLE[engine];
  const v = Math.abs(speed);
  const gear = Math.min(4, Math.floor(v / 8));
  const through = v < 0.5 ? 0 : clamp01((v - gear * 8) / 8) * 0.55 + 0.45 * Math.min(1, v / 8);
  return ((idle + span * through) / 60) * firings;
}

/** Pitch multiplier for a source and listener moving along the line between them. */
export function doppler(listenerTowards: number, sourceAway: number): number {
  return clamp((SOUND + listenerTowards) / (SOUND + sourceAway), 0.65, 1.55);
}

export interface TrafficSound {
  update(cars: readonly Vehicle[], listener: Listener, player: Mover, dt: number): Soundtrack;
}

export function createTrafficSound(random: () => number = Math.random): TrafficSound {
  let slots: Array<number | null> = Array.from({ length: MAX_TRAFFIC_VOICES }, () => null);
  const ahead = new Map<number, number>();
  const prevSpeeds = new Map<number, number>();
  const horns = new Map<number, { left: number; rest: number }>();
  const airBrakes = new Map<number, { left: number; rest: number }>();
  let waiting = 0;

  const honk = (id: number, seconds: number): void => {
    const horn = horns.get(id);
    if (horn && horn.rest > 0) return;
    horns.set(id, { left: seconds, rest: 7 });
  };

  const triggerAirBrake = (id: number): void => {
    const existing = airBrakes.get(id);
    if (existing && existing.rest > 0) return;
    airBrakes.set(id, { left: 0.48, rest: 6 });
  };

  return {
    update(cars, listener, player, dt) {
      for (const [id, horn] of horns) {
        const next = { left: horn.left - dt, rest: horn.rest - dt };
        if (next.rest <= 0) horns.delete(id);
        else horns.set(id, next);
      }
      for (const [id, ab] of airBrakes) {
        const next = { left: ab.left - dt, rest: ab.rest - dt };
        if (next.rest <= 0) airBrakes.delete(id);
        else airBrakes.set(id, next);
      }

      let whoosh: Whooshed | null = null;
      let stuck = false;
      const seen = new Set<number>();
      for (const car of cars) {
        const offset = car.s - player.s;
        if (Math.abs(offset) > 160) continue;
        seen.add(car.id);
        if (car.horn) honk(car.id, car.horn);
        const before = ahead.get(car.id);
        ahead.set(car.id, offset);
        const prevV = prevSpeeds.get(car.id);
        prevSpeeds.set(car.id, car.v);

        const spec = specOf(car.kind);
        const tKind = trafficKindFromSpec(spec.id, spec.engine);
        const derivedAccel = prevV !== undefined && dt > 0 ? (car.v - prevV) / dt : car.accel;
        // Heavy commercial vehicles vent pneumatic air brakes on hard deceleration or coming to a halt.
        if (
          (tKind === 'truck' || tKind === 'bus')
          && ((Math.min(car.accel, derivedAccel) < -2.0 && car.v < 18) || (prevV !== undefined && prevV > 1.5 && car.v <= 1.5))
        ) {
          triggerAirBrake(car.id);
        }

        const closing = Math.abs(player.vs - car.v * car.dir);
        const lateral = car.u - player.u;
        const clearance = Math.abs(lateral) - halfWidth(car) - player.halfWidth;
        // It has just drawn level and gone by.
        if (before !== undefined && Math.sign(before) !== Math.sign(offset) && Math.abs(before - offset) < 8
          && closing > 11 && Math.abs(lateral) < 9) {
          const strength = clamp01(closing / 55) * clamp01(1.15 - Math.abs(lateral) / 9);
          const side = (worldX(car) - listener.x) * listener.rightX + (-car.s - listener.z) * listener.rightZ;
          whoosh = { strength, pan: clamp(side / 2.5, -0.9, 0.9) };
          if (clearance < 0.65 && random() < 0.75) honk(car.id, 0.45 + random() * 0.6);
        }
        // Head-on in the same lane.
        if (car.dir < 0 && offset > 0 && offset < 75 && player.vs > 8 && clearance < -0.5) honk(car.id, 1.1);
        // Held up behind a car that has stopped in the lane.
        if (car.dir > 0 && offset < 0 && offset > -22 && car.v < 1.5 && Math.abs(player.vs) < 1 && clearance < 0) {
          stuck = true;
          if (waiting > 4) {
            honk(car.id, 0.3);
            waiting = 0;
          }
        }
      }
      waiting = stuck ? waiting + dt : 0;
      for (const id of ahead.keys()) if (!seen.has(id)) ahead.delete(id);
      for (const id of prevSpeeds.keys()) if (!seen.has(id)) prevSpeeds.delete(id);

      const near = cars
        .map((car) => ({ car, dx: worldX(car) - listener.x, dz: -car.s - listener.z }))
        .map((c) => ({ ...c, distance: Math.hypot(c.dx, c.dz) }))
        .filter((c) => c.distance < HEARD)
        // A voice already playing keeps its place unless clearly out-ranked.
        .sort((a, b) => a.distance * (slots.includes(a.car.id) ? 0.85 : 1) - b.distance * (slots.includes(b.car.id) ? 0.85 : 1))
        .slice(0, MAX_TRAFFIC_VOICES);
      const wanted = new Set(near.map((c) => c.car.id));
      slots = slots.map((id) => (id !== null && wanted.has(id) ? id : null));
      for (const { car } of near) {
        if (slots.includes(car.id)) continue;
        const free = slots.indexOf(null);
        if (free >= 0) slots = slots.map((id, i) => (i === free ? car.id : id));
      }

      const voices: TrafficAudioVoice[] = [];
      for (const id of slots) {
        if (id === null) continue;
        const found = near.find((c) => c.car.id === id);
        if (!found) continue;
        const { car } = found;
        const spec = specOf(car.kind);
        const kind = trafficKindFromSpec(spec.id, spec.engine);
        const horn = horns.get(car.id);
        const ab = airBrakes.get(car.id);
        voices.push({
          id: car.id,
          kind,
          pos: [worldX(car), roadY(car.s) + 1.2, -car.s],
          vel: patrolRoad ? [
            car.dir * (Math.sin(car.yaw) * car.v + Math.cos(car.yaw) * car.vu), 0,
            car.dir * (-Math.cos(car.yaw) * car.v + Math.sin(car.yaw) * car.vu),
          ] : curvedRoadVelocity(car.s, car.v, car.dir),
          speed: Math.abs(car.v),
          accel: car.accel,
          horn: horn !== undefined && horn.left > 0,
          airBrake: ab !== undefined && ab.left > 0,
        });
      }
      return { voices, whoosh };
    },
  };
}
