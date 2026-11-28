/** Points and achievements in the running game. */
import type { FeatureFactory } from '../game/feature';
import { element } from '../ui/hud';
import { createScorekeeper } from './keeper';
import { createPopups } from './popups';
import { createProgressStore } from './store';

export const createScoringFeature: FeatureFactory = async () => {
  const keeper = createScorekeeper(createProgressStore());
  const popups = createPopups(element('hud'));
  // Leaving the page must not lose the last few seconds of figures.
  addEventListener('pagehide', () => keeper.flush());

  return {
    update(frame) {
      const added = keeper.step(frame);
      if (added.length) popups.show(added);
      popups.update(frame.dt, keeper.points);
    },
  };
};
