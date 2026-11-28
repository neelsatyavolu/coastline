/** Vegetation that follows the camera, and the quality setting for all of it. */
import type { FeatureFactory } from '../../game/feature';
import { applyFloraQuality, floraDetail } from './detail';
import { createGrassField } from './grassField';

export const floraFeature: FeatureFactory = async ({ sky }) => {
  const grass = createGrassField(sky.sunDirection);
  return {
    group: grass.group,
    update({ camera, originS, quality, time }) {
      applyFloraQuality(quality);
      grass.update(originS - camera.position.z, originS, floraDetail.coverReach.value, time);
    },
  };
};
