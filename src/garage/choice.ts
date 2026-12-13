/** The car and paint the player has chosen: read from the saved progress, changed in the garage. */
import { CARS, carById } from '../car/catalog';
import type { CarEntry, CarId } from '../car/catalog/types';
import { paintUnlocked } from '../challenges/paints';
import type { Progress } from '../game/progress';

export interface GarageChoice {
  readonly car: CarId;
  /** Index into the car's `look.paints`. */
  readonly paint: number;
}

/** A paint index the car really has and `points` have opened, else its first paint. */
export function paintFor({ look }: CarEntry, paint: number, points: number): number {
  const real = Number.isInteger(paint) && paint >= 0 && paint < look.paints.length;
  return real && paintUnlocked(paint, points) ? paint : 0;
}

/**
 * The saved choice, made valid. `?car=<id>` picks the car for this visit only
 * (automated checks use it); an unknown id gives the GT3.
 */
export function initialChoice(progress: Progress, search: string): GarageChoice {
  const asked = new URLSearchParams(search).get('car');
  const entry = CARS.find(({ spec }) => spec.id === (asked ?? progress.car)) ?? carById('gt3');
  return { car: entry.spec.id, paint: asked === null ? paintFor(entry, progress.paint, progress.points) : 0 };
}

/** The progress with this choice in it; everything else is kept. */
export function withChoice(progress: Progress, choice: GarageChoice): Progress {
  return { ...progress, car: choice.car, paint: choice.paint };
}

/** The car `step` places along the catalogue, wrapping round. */
export function cycleCar(id: CarId, step: number): CarId {
  const index = CARS.findIndex((car) => car.spec.id === id);
  const next = (((index < 0 ? 0 : index) + step) % CARS.length + CARS.length) % CARS.length;
  return CARS[next]!.spec.id;
}
