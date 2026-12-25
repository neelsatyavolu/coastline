/** A shift that sets out at golden hour works on into the night. */
import type { ConditionsId } from '../world/conditions/presets';
import type { ShiftRun } from './shiftRun';

/** The hour of each call. */
const HOURS: readonly ConditionsId[] = ['golden', 'golden', 'dusk', 'dusk', 'night'];

/** The next call's hour comes while the last one is being written up. */
export function hourOf({ number, closed }: Pick<ShiftRun, 'number' | 'closed'>): ConditionsId {
  return HOURS[Math.min(HOURS.length - 1, number - 1 + (closed ? 1 : 0))]!;
}
