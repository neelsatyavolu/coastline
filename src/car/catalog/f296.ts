/**
 * Figures approximating the Ferrari 296 GT3: 3.0 L twin-turbo 120-degree V6, six-speed sequential.
 *
 * Published: 600 PS (441 kW) at 7,250 rpm and 712 Nm at 5,500 (both set by balance of
 * performance), 1,250 kg dry-weight class, 2.66 m wheelbase, 2.05 m wide
 * (ferrari.com/en-US/competizioni-gt/296-gt3); 4.565 m long (tempestaracing.com/cars/4106,
 * ours is the built model's length with splitter and wing). Not published and estimated:
 * gear ratios, rev limit, weight spread, tyres, aerodynamics, brakes, top speed.
 */
import type { CarEntry } from './types';

export const F296: CarEntry = {
  spec: {
    id: 'f296',
    name: 'Ferrari 296 GT3',

    mass: 1300,
    yawInertia: 1650,
    wheelbase: 2.66,
    // 44% of the weight on the front axle.
    toFront: 1.49,
    toRear: 1.17,
    cgHeight: 0.37,
    halfWidth: 1.03,
    halfLength: 2.37,
    // The body's middle, measured from the built model.
    bodyAhead: 0.27,
    track: 1.69,
    wheelRadius: 0.345,

    grip: 1.52,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.95,
    downforceArea: 2.5,
    rollingResistance: 0.014,
    brakeForce: 20000,
    brakeBias: 0.6,
    frontDrive: 0,

    torque: [
      [0, 320], [1100, 400], [2500, 540], [3500, 640], [4500, 695], [5500, 712],
      [6500, 650], [7250, 581], [7800, 510], [8200, 340],
    ],
    idleRpm: 1200,
    redlineRpm: 8000,
    launchRpm: 4500,
    gears: [2.95, 2.14, 1.67, 1.36, 1.13, 0.96],
    reverseGear: 2.7,
    finalDrive: 3.55,
    efficiency: 0.92,
    shiftSeconds: 0.07,
    // About 285 km/h.
    topSpeed: 79,
  },
  look: {
    model: 'models/cars/f296.glb',
    // The livery is a texture, so white keeps its colours.
    paints: [{ name: 'Vista AF Corse', colour: 0xffffff }],
    materials: [
      { match: /^mat_220$/, role: 'paint', tune: { metalness: 0.1, roughness: 0.4, envMapIntensity: 0.8 } },
      { match: /^Window$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.14 } },
      { match: /^mat_235$/, role: 'tyre' },
      { match: /^mat_(36|75|232)$/, role: 'metal' },
      { match: /^AR3DMat|^mat_50$/, role: 'lamp' },
      { match: /^mat_(45|46|47|214|217|221|223|224|225|226)$|grey/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    mounts: {
      cockpit: { eye: [-0.33, 0.98, -0.06], aim: [-0.32, 0.48, -3], fov: 62 },
      hood: { eye: [0, 1.02, -1.35], aim: [0, 0.74, -7], fov: 66 },
      bumper: { eye: [0, 0.44, -2.74], aim: [0, 0.44, -8], fov: 70 },
      wheel: { eye: [1.66, 0.62, 2.25], aim: [0.88, 0.42, -2], fov: 62 },
    },
    chase: { distance: 6, height: 1.74 },
    credit: {
      title: 'Ferrari 296 GT3',
      author: 'MattDoesBlender (https://sketchfab.com/MattDoesBlender)',
      url: 'https://sketchfab.com/3d-models/ferrari-296-gt3-e6760847bb2d4b579d43cf916f348526',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
