/** Everything that moves in the air: cloud and fog drift, dust and seabirds. */
import * as THREE from 'three';
import type { FeatureFactory } from '../../game/feature';
import { atmosphere } from '../atmosphere';
import { createBirds } from './birds/birds';
import { createDust } from './dust';
import { skyMotion } from './skyDome';

/** Wind over the sea in metres per second, along world X and Z. */
const WIND = [2.6, 1.4] as const;
/** Cloud shadows outrun the sea fog by this factor. */
const CLOUD_PACE = 2.6;

/** Moves the fog and cloud shadows with the wind; only the wind is scaled, never the origin. */
export function driftAir(time: number, originS: number): void {
  atmosphere.uFogShift.value.set(WIND[0] * time, WIND[1] * time - originS);
  atmosphere.uCloudShift.value.set(WIND[0] * CLOUD_PACE * time, WIND[1] * CLOUD_PACE * time - originS);
}

export const createAir: FeatureFactory = async ({ sky }) => {
  const birds = createBirds();
  const dust = createDust(atmosphere.uSunDisc.value, sky.sunDirection);
  const group = new THREE.Group().add(birds.group, dust.points);

  return {
    group,
    update(frame) {
      const rich = frame.quality !== 'low';
      atmosphere.uFogBank.value = rich ? 1 : 0;
      driftAir(frame.time, frame.originS);
      skyMotion.uAirTime.value = frame.time;
      skyMotion.uSkyDetail.value = rich ? 1 : 0;
      birds.update(frame);
      dust.points.visible = rich && frame.view !== 'cockpit';
      if (dust.points.visible) dust.update(frame.time, frame.speed, frame.renderHeight);
    },
  };
};
