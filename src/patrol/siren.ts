import type { CarState } from '../car/physics';
import type { SirenMode } from '../audio/types';
import { worldX, type Vehicle } from '../traffic/sim/state';

type Choice = 'wail' | 'yelp' | 'phaser' | 'hiLo' | 'rumbler' | 'auto' | 'off';
const modes: readonly Choice[] = ['wail', 'yelp', 'phaser', 'hiLo', 'rumbler', 'auto', 'off'];
const names: Record<SirenMode, string> = {
  wail: 'Wail', yelp: 'Yelp', phaser: 'Piercer', hiLo: 'Hi-lo', horn: 'Air horn', rumbler: 'Rumbler', off: 'Off',
};

export function createSiren() {
  let index = 0;
  let busy = 0;
  let tone: SirenMode = 'wail';
  return {
    get tone() { return tone; },
    /** A second tone played with `tone` from the same car: the Rumbler under the yelp. */
    get layer(): SirenMode | null { return modes[index] === 'rumbler' && tone !== 'horn' ? 'rumbler' : null; },
    get label() {
      const mode = modes[index]!;
      if (mode === 'rumbler' && tone !== 'horn') return 'Yelp + Rumbler';
      return (mode === 'auto' && tone !== 'horn' ? 'Auto · ' : '') + names[tone];
    },
    cycle() { index = (index + 1) % modes.length; },
    update(horn: boolean, car: CarState, traffic: readonly Vehicle[], dt: number) {
      const mode = modes[index]!;
      // Stay on yelp through a group of cars instead of switching back in every gap.
      if (mode === 'auto' && traffic.some((v) => {
        const dx = worldX(v) - car.x;
        const dz = -v.s - car.z;
        return dx * dx + dz * dz < 85 ** 2 && dx * Math.sin(car.heading) - dz * Math.cos(car.heading) > 0;
      })) busy = 2;
      else busy = Math.max(0, busy - dt);
      tone = horn ? 'horn' : mode === 'auto' ? busy > 0 ? 'yelp' : 'wail' : mode === 'rumbler' ? 'yelp' : mode;
    },
  };
}
