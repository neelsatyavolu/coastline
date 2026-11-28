/** Figures approximating the Porsche Taycan 4S: two motors, all wheel drive, two speeds. */
import type { CarEntry } from './types';

export const TAYCAN: CarEntry = {
  spec: {
    id: 'taycan',
    name: 'Porsche Taycan',

    mass: 2220,
    yawInertia: 3300,
    wheelbase: 2.9,
    toFront: 1.47,
    toRear: 1.43,
    // The battery is the floor.
    cgHeight: 0.4,
    halfWidth: 0.985,
    halfLength: 2.48,
    track: 1.728,
    wheelRadius: 0.394,

    // Heavy and planted: it leans on wide tyres and lets go gently.
    grip: 1.34,
    tyreStiffness: 10.5,
    tyreShape: 1.3,

    dragArea: 0.55,
    downforceArea: 0.6,
    rollingResistance: 0.011,
    brakeForce: 31000,
    brakeBias: 0.6,
    frontDrive: 0.4,

    // Both motors together: 650 Nm up to the base speed, then 420 kW.
    torque: [
      [0, 560], [2000, 620], [3500, 650], [6170, 650], [8000, 501], [10000, 401],
      [12000, 334], [14000, 286], [16000, 251],
    ],
    idleRpm: 0,
    redlineRpm: 16000,
    launchRpm: 0,
    // First for pulling away, second for the autobahn.
    gears: [1.54, 1],
    reverseGear: 1.54,
    finalDrive: 8.05,
    efficiency: 0.93,
    shiftSeconds: 0.1,
    topSpeed: 250 / 3.6,
  },
  look: {
    model: 'models/cars/taycan.glb',
    paints: [
      { name: 'Frozen blue', colour: 0x7fa9c4 },
      { name: 'Carrara white', colour: 0xe6e7e4 },
      { name: 'Jet black', colour: 0x08090b },
      { name: 'Carmine red', colour: 0x7c0c18 },
      { name: 'Volcano grey', colour: 0x44474b },
      { name: 'Mamba green', colour: 0x2f5a1c },
    ],
    // The source colours most parts pure black: the cabin is lifted in the asset build.
    materials: [
      { match: /^corpus1$/, role: 'paint' },
      { match: /^glass2$/, role: 'glass', tune: { color: 0x0a0e11, opacity: 0.3 } },
      { match: /^Glass_headlight$/, role: 'glass', tune: { opacity: 0.16 } },
      { match: /^Rubber1$/, role: 'tyre', tune: { color: 0x0c0d0e } },
      { match: /^Whel_color_white$/, role: 'metal', tune: { color: 0xc3c7cb, metalness: 0.85, roughness: 0.3 } },
      { match: /^Whel_color_black$/, role: 'metal', tune: { color: 0x101113, metalness: 0.7, roughness: 0.45 } },
      { match: /^(whell_metal|lambert1)$/, role: 'metal' },
      { match: /^(Carbon_black1|SKIN|Potolok1)$/, role: 'cabin' },
      { match: /^Black_plastick1$/, role: 'trim', tune: { color: 0x0b0c0e, metalness: 0.2 } },
      { match: /headlight_white|red_headlight/, role: 'lamp' },
      { match: /./, role: 'trim' },
    ],
    dash: 'electric',
    mounts: {
      cockpit: { eye: [-0.47, 1.19, -0.05], aim: [-0.45, 0.86, -3.5], fov: 70 },
      hood: { eye: [0, 1.17, -1.15], aim: [0, 0.86, -7], fov: 66 },
      bumper: { eye: [0, 0.46, -2.66], aim: [0, 0.46, -8], fov: 70 },
      wheel: { eye: [1.62, 0.66, 2.45], aim: [0.86, 0.46, -2], fov: 62 },
    },
    chase: { distance: 6.2, height: 1.82 },
    credit: {
      title: 'Porshe Taycan',
      author: 'Mikhail Hamanovich (https://sketchfab.com/mihailhamanovich)',
      url: 'https://sketchfab.com/3d-models/porshe-taycan-c6004141452e4d3ab048bf0fee52666d',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
