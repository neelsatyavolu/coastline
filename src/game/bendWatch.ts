/**
 * Announces each sharp section once, when a car driving up the road first comes
 * within its warning distance. A section is announced again only after the car
 * is put back on the road before it starts.
 */
import { speedOf, type CarState } from '../car/physics';
import { nextBend, warningDistance } from '../world/bends';
import { roadHeading, toRoadCoords } from '../world/road';
import type { EventBus } from './events';

export interface BendWatch {
  step(car: CarState): void;
  /** The car has been put back on the road at distance `s`. */
  reset(s: number): void;
}

export function createBendWatch(events: EventBus): BendWatch {
  /** Where the announced sections start. */
  let announced: readonly number[] = [];
  return {
    step(car) {
      const { s } = toRoadCoords(car.x, car.z);
      const bend = nextBend(s);
      if (!bend || announced.includes(bend.start)) return;
      const distance = bend.start - s;
      if (distance < 0 || distance > warningDistance(speedOf(car), bend.mph)) return;
      // Warnings, like the roadside signs, are for traffic going up the road.
      if (Math.cos(car.heading - roadHeading(s)) <= 0) return;
      announced = [...announced, bend.start];
      events.emit({ type: 'bendAhead', grade: bend.grade, direction: bend.entry, distance });
    },
    reset(s) {
      announced = announced.filter((start) => start <= s);
    },
  };
}
