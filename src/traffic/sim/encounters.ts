/**
 * What happens between the player and traffic, reported once: crashes, and near
 * misses.
 *
 * A near miss is a pass: the player goes from wholly behind a vehicle (as the
 * player is travelling, so oncoming traffic counts and being overtaken does not)
 * to wholly past it, the bodies never touch, and at their closest they are under
 * NEAR_GAP apart with the player faster than NEAR_SPEED. Each vehicle can give
 * one near miss, and none once it has been touched.
 */
import type { CarSpec } from '../../car/catalog/types';
import { speedOf, type CarState } from '../../car/physics';
import { createContactLog, type EventBus } from '../../game/events';
import { roadHeading } from '../../world/road';
import { clearance, playerBox, vehicleBox } from './collision';
import { halfLength, type Vehicle } from './state';

export const NEAR_GAP = 1.2;
export const NEAR_SPEED = 20;
/** Vehicles further than this along the road are not being passed. */
const WATCH = 30;

export interface Touch {
  readonly id: number;
  /** Closing speed along the contact normal, m/s. */
  readonly closing: number;
}

interface Pass {
  /** Which way along the road the player was going. */
  readonly way: 1 | -1;
  /** Smallest clear distance so far, and the player's speed then. */
  readonly gap: number;
  readonly speed: number;
}

export interface Encounters {
  /** After one physics step of the traffic: the player's car and what it touched. */
  step(spec: CarSpec, car: CarState, vehicles: readonly Vehicle[], touches: readonly Touch[], dt: number): void;
  /** Forgets passes and contacts under way, as when the car is moved. */
  reset(): void;
  /** Forgets passes under way, as when the player takes over from the self-driving car. */
  forgetPasses(): void;
}

export function createEncounters(events: EventBus): Encounters {
  const contacts = createContactLog();
  const passes = new Map<number, Pass>();
  /** Vehicles that have given their near miss, or been touched. */
  const spent = new Set<number>();
  let time = 0;

  const watch = (spec: CarSpec, car: CarState, vehicle: Vehicle): void => {
    const road = roadHeading(vehicle.s);
    const own = vehicleBox(vehicle);
    // How far the player is ahead of the vehicle, along the road.
    const along = (car.x - own.x) * Math.sin(road) - (car.z - own.z) * Math.cos(road);
    if (Math.abs(along) > WATCH) {
      passes.delete(vehicle.id);
      return;
    }
    const velocity = car.vf * Math.cos(car.heading - road) - car.vr * Math.sin(car.heading - road);
    const way = velocity < 0 ? -1 : 1;
    const lead = along * way;
    const clear = spec.halfLength + halfLength(vehicle);
    const known = passes.get(vehicle.id);
    const pass = known?.way === way ? known : undefined;
    if (!pass && lead > -clear) {
      passes.delete(vehicle.id);
      return;
    }
    const gap = clearance(playerBox(spec, car), own);
    const closest: Pass = pass && pass.gap <= gap ? pass : { way, gap, speed: speedOf(car) };
    if (lead < clear) {
      passes.set(vehicle.id, closest);
      return;
    }
    passes.delete(vehicle.id);
    if (closest.gap >= NEAR_GAP || closest.speed <= NEAR_SPEED) return;
    spent.add(vehicle.id);
    events.emit({ type: 'nearMiss', speed: closest.speed, gap: closest.gap });
  };

  return {
    step(spec, car, vehicles, touches, dt) {
      time += dt;
      for (const { id, closing } of touches) {
        spent.add(id);
        passes.delete(id);
        if (contacts.touch(id, closing, time)) events.emit({ type: 'crash', target: 'traffic', speed: closing, id });
      }
      for (const vehicle of vehicles) if (!spent.has(vehicle.id)) watch(spec, car, vehicle);
    },
    reset() {
      passes.clear();
      contacts.clear();
    },
    forgetPasses() {
      passes.clear();
    },
  };
}
