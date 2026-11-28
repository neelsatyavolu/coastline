/** Everything about the sea that follows the car: shore, spray, boats and the whale. */
import * as THREE from 'three';
import type { FeatureFactory } from '../../game/feature';
import { ROWS, createShoreField } from './shoreField';
import { createSpray } from './spray';
import { ORIGIN_WRAP, seaSettings, seaUniforms } from './uniforms';
import { createVessels } from './vessels';
import { createWhale } from './whale';

/** Shore rows built per frame: a trickle while driving, more to catch up. */
const TRICKLE = 3;
const CATCH_UP = 24;
/** Road ahead that should always be known before the trickle is enough. */
const COMFORT = 900;
/** Where the car waits on the title screen. */
const START = 60;

export const createSeaFeature: FeatureFactory = async ({ sky }) => {
  const shore = createShoreField();
  seaUniforms.uShoreLine.value = shore.line;
  seaUniforms.uShoreField.value = shore.field;
  const spray = createSpray(sky);
  const vessels = createVessels();
  const whale = createWhale();
  const group = new THREE.Group();
  group.add(spray.mesh, vessels.group, whale.mesh);
  // The whole first window is filled while the loading bar is still up.
  let ahead = shore.update(START, ROWS)[1] - START;

  return {
    group,
    update({ time, carS, originS, camera, quality }) {
      const low = quality === 'low';
      seaSettings.low = low;
      seaUniforms.uDetail.value = low ? 0 : 1;
      seaUniforms.uOrigin.value = originS % ORIGIN_WRAP;
      const [from, to] = shore.update(carS, ahead < COMFORT ? CATCH_UP : TRICKLE);
      ahead = to - carS;
      seaUniforms.uShoreSpan.value.set(originS - to, originS - from);
      vessels.update(time, carS, originS, camera);
      const spout = whale.update(time, carS, originS);
      spray.mesh.visible = !low;
      if (!low) spray.update(carS, originS, spout);
    },
  };
};
