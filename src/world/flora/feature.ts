/** Vegetation that follows the camera, and the quality setting for all of it. */
import type { FeatureFactory } from '../../game/feature';
import { applyFloraQuality, floraDetail } from './detail';
import { createGrassField } from './grassField';

export const floraFeature: FeatureFactory = async ({ sky }) => {
  const grass = createGrassField(sky.sunDirection);
  // Tufts behind the car are specks in the mirror.
  grass.group.userData.notInMirror = true;
  return {
    group: grass.group,
    update({ camera, originS, quality, time }) {
      applyFloraQuality(quality);
      grass.update(originS - camera.position.z, originS, floraDetail.coverReach.value, time);
    },
  };
};
