/** Figures approximating the McLaren 720S Spider, twin-turbo V8 and seven-speed DCT. */
import type { CarEntry } from './types';

export const SPIDER720: CarEntry = {
  spec: {
    id: '720s',
    name: 'McLaren 720S Spider',

    mass: 1468,
    yawInertia: 1840,
    wheelbase: 2.67,
    toFront: 1.45,
    toRear: 1.22,
    cgHeight: 0.4,
    halfWidth: 0.965,
    halfLength: 2.272,
    bodyAhead: 0.243,
    track: 1.616,
    wheelRadius: 0.32,

    grip: 1.5,
    tyreStiffness: 11.5,
    tyreShape: 1.32,

    dragArea: 0.8,
    downforceArea: 1.1,
    rollingResistance: 0.013,
    brakeForce: 21200,
    brakeBias: 0.6,
    frontDrive: 0,

    torque: [
      [0, 250], [1000, 340], [2000, 490], [3000, 640], [4000, 725], [5500, 770],
      [6000, 755], [6500, 738], [7000, 710], [7500, 674], [8100, 585], [8300, 410],
    ],
    idleRpm: 950,
    redlineRpm: 8100,
    launchRpm: 4100,
    gears: [2.75, 2.12, 1.7, 1.41, 1.2, 1.04, 0.92],
    reverseGear: 2.8,
    finalDrive: 2.98,
    efficiency: 0.92,
    shiftSeconds: 0.075,
    topSpeed: 341 / 3.6,
  },
  look: {
    model: 'models/cars/720s.glb',
    paints: [
      { name: 'Aztec Gold', colour: 0xcc872f },
      { name: 'Belize Blue', colour: 0x00778f },
      { name: 'Glacier White', colour: 0xe3e6e9 },
      { name: 'Onyx Black', colour: 0x11141a },
    ],
    materials: [
      { match: /^Car_Paint$/, role: 'paint' },
      { match: /^(Glass|Car_windshield_glass)$/, role: 'glass', tune: { opacity: 0.21 } },
      { match: /^Glass_dark$/, role: 'glass', tune: { opacity: 0.55 } },
      { match: /^Tire$/, role: 'tyre', tune: { color: 0x242527 } },
      { match: /^Alloy$/, role: 'metal', tune: { color: 0x666971, metalness: 0.8, roughness: 0.25 } },
      { match: /^Carbon_Fiber/, role: 'trim', tune: { color: 0x1a1c1f, roughness: 0.32 } },
      { match: /^Car_leather_red/, role: 'cabin', tune: { color: 0x871d17 } },
      { match: /^Car_plastic_dark|Textile|Leather/, role: 'cabin', tune: { color: 0x232527 } },
      { match: /^Car_chrome/, role: 'metal', tune: { color: 0x62666b, roughness: 0.31 } },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.345, 0.998, -0.24], aim: [-0.32, 0.54, -3], fov: 62 },
      hood: { eye: [0, 1.02, -1.42], aim: [0, 0.74, -7], fov: 66 },
      bumper: { eye: [0, 0.4, -2.6], aim: [0, 0.4, -8], fov: 70 },
      wheel: { eye: [1.63, 0.6, 2.32], aim: [0.8, 0.4, -2], fov: 62 },
    },
    chase: { distance: 5.8, height: 1.68 },
    credit: {
      title: 'McLaren 720s Spider',
      author: 'Mpgs Studios (https://sketchfab.com/mpgs.studio)',
      url: 'https://sketchfab.com/3d-models/mclaren-720s-spider-e820cf40821940bcafebf24bec693d16',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
