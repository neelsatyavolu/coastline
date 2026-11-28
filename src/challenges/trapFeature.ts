/** Speed traps in the running game: reports each pass and shows the next camera. */
import type { FeatureFactory } from '../game/feature';
import { NO_WATCH, nextTrap, stepTrap, type TrapWatch } from './speedTrap';
import { createTrapScene } from './trapScene';

/** A passed trap stays in the mirror this far. */
const KEPT_BEHIND = 150;

export const createSpeedTrapFeature: FeatureFactory = async ({ events }) => {
  const scene = await createTrapScene();
  let watch: TrapWatch = NO_WATCH;

  return {
    group: scene.group,
    update({ carS, originS, speed, selfDriving, dt }) {
      if (dt > 0) {
        const step = stepTrap(watch, { s: carS, speed, selfDriving });
        watch = step.watch;
        if (step.speed !== null) {
          events.emit({ type: 'speedTrap', speed: step.speed });
          scene.flash();
        }
      }
      scene.show(nextTrap(carS - KEPT_BEHIND), originS);
      scene.update(dt);
    },
  };
};
