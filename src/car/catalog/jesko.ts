/** Figures approximating the Koenigsegg Jesko: 5.0 L twin-turbo flat-plane V8, nine-speed multi-clutch. */
import type { CarEntry } from './types';

export const JESKO: CarEntry = {
  spec: {
    id: 'jesko',
    name: 'Koenigsegg Jesko',

    mass: 1420,
    yawInertia: 1770,
    wheelbase: 2.7,
    // 45% of the weight on the front axle.
    toFront: 1.485,
    toRear: 1.215,
    cgHeight: 0.36,
    halfWidth: 1.015,
    halfLength: 2.305,
    // The body's middle, measured from the built model.
    bodyAhead: 0.19,
    track: 1.68,
    wheelRadius: 0.363,

    grip: 1.65,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.55,
    // About 800 kg at 275 km/h.
    downforceArea: 2.2,
    rollingResistance: 0.014,
    brakeForce: 23000,
    brakeBias: 0.6,
    frontDrive: 0,

    torque: [
      [0, 550], [1000, 700], [2000, 1000], [3000, 1250], [4000, 1420], [5100, 1500], [6000, 1480],
      [7000, 1350], [7800, 1169], [8500, 1000], [8800, 800],
    ],
    idleRpm: 1000,
    redlineRpm: 8500,
    launchRpm: 4500,
    gears: [3.0, 2.58, 2.22, 1.91, 1.64, 1.41, 1.21, 1.04, 0.9],
    reverseGear: 2.8,
    finalDrive: 2.75,
    efficiency: 0.92,
    // The light speed transmission can jump to any gear almost at once.
    shiftSeconds: 0.04,
    // 450 km/h, governed; ninth runs out at about 470.
    topSpeed: 125,
  },
  look: {
    model: 'models/cars/jesko.glb',
    paints: [
      { name: 'Tang Orange', colour: 0xd4520f },
      { name: 'Crystal White', colour: 0xf0f0ec },
      { name: 'Racing Red', colour: 0xa8160f },
      { name: 'Koenigsegg Blue', colour: 0x1f4fa0 },
      { name: 'Graphite', colour: 0x4a4c50 },
    ],
    materials: [
      { match: /mm_ext1$/, role: 'paint' },
      { match: /mm_windows1$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.5 } },
      // The cabin's copy of each window; it is drawn opaque black in the source.
      { match: /^Glass_Blask$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.25 } },
      { match: /mm_tyre1$/, role: 'tyre' },
      { match: /mm_(wheel1|rotor1)$/, role: 'metal' },
      { match: /mm_lights1$/, role: 'lamp' },
      { match: /^(material|Tela_Int|PLASTICO_OPCAO|phong2)$|mm_cab1$/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    mounts: {
      cockpit: { eye: [-0.32, 0.95, -0.14], aim: [-0.3, 0.43, -3.4], fov: 62 },
      hood: { eye: [0, 1.12, -1.2], aim: [0, 0.8, -7], fov: 66 },
      bumper: { eye: [0, 0.42, -2.62], aim: [0, 0.42, -8], fov: 70 },
      wheel: { eye: [1.64, 0.62, 2.25], aim: [0.86, 0.42, -2], fov: 62 },
    },
    chase: { distance: 6, height: 1.72 },
    credit: {
      title: '2020 Koenigsegg Jesko',
      author: 'Ddiaz Design (https://sketchfab.com/ddiaz-design)',
      url: 'https://sketchfab.com/3d-models/2020-koenigsegg-jesko-c657f51fb0db43e38fea172dfa385287',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
