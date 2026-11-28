/** Points and achievements in the running game. */
import type { AudioEvent } from '../audio/types';
import type { FeatureFactory } from '../game/feature';
import { element } from '../ui/hud';
import { createScorekeeper } from './keeper';
import { createPopups } from './popups';
import { createProgressStore } from './store';

export const createScoringFeature: FeatureFactory = async () => {
  const pendingAudio: AudioEvent[] = [];
  const keeper = createScorekeeper(createProgressStore(), (ev) => pendingAudio.push(ev));
  const popups = createPopups(element('hud'));
  // Leaving the page must not lose the last few seconds of figures.
  addEventListener('pagehide', () => keeper.flush());

  return {
    update(frame) {
      pendingAudio.length = 0;
      const added = keeper.step(frame);
      if (frame.audio) {
        for (const ev of pendingAudio) frame.audio.event(ev);
      }
      if (added.length) popups.show(added);
      popups.update(frame.dt, keeper.points);
    },
  };
};
