/** The car and paint the player has chosen: read from the saved progress, changed in the garage. */
import { CARS, POLICE_CARS, carById, isPolice } from '../car/catalog';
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

/** The cars offered alongside this one: the cruisers in patrol, else the garage. */
export const carsBeside = (id: CarId): readonly CarEntry[] => (isPolice(id) ? POLICE_CARS : CARS);

/** The car `step` places along its list, wrapping round. */
export function cycleCar(id: CarId, step: number): CarId {
  const cars = carsBeside(id);
  const index = cars.findIndex((car) => car.spec.id === id);
  const next = (((index < 0 ? 0 : index) + step) % cars.length + cars.length) % cars.length;
  return cars[next]!.spec.id;
}

const PATROL_KEY = 'coastline.patrolCar';

/** The cruiser for highway patrol: `?patrol=<id>`, else the last one driven, else the V8 cruiser. */
export function patrolChoice(search: string, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): GarageChoice {
  const asked = new URLSearchParams(search).get('patrol') || (() => {
    try { return storage?.getItem(PATROL_KEY) ?? ''; } catch { return ''; }
  })();
  return { car: isPolice(asked) ? asked as CarId : 'patrol', paint: 0 };
}

/** Remembers a cruiser apart from the garage car, which stays the one saved in progress. */
export function rememberPatrolCar(id: CarId, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try { storage?.setItem(PATROL_KEY, id); } catch { /* Private browsing: the V8 comes back next visit. */ }
}
