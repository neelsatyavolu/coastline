/** Figures approximating the Porsche 918 Spyder: 4.6 L flat-plane V8 with two motors, seven-speed PDK. */
import type { CarEntry } from './types';

export const P918: CarEntry = {
  spec: {
    id: '918',
    name: 'Porsche 918 Spyder',

    mass: 1675,
    yawInertia: 2050,
    wheelbase: 2.73,
    // 45% of the weight on the front axle.
    toFront: 1.5,
    toRear: 1.23,
    cgHeight: 0.4,
    halfWidth: 0.97,
    halfLength: 2.3225,
    // The body's middle, measured from the built model.
    bodyAhead: 0.224,
    track: 1.66,
    wheelRadius: 0.358,

    grip: 1.45,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.68,
    // About 230 kg at 300 km/h.
    downforceArea: 0.6,
    rollingResistance: 0.014,
    brakeForce: 20000,
    brakeBias: 0.62,
    // The front motor drives the front axle.
    frontDrive: 0.25,

    // 1,280 Nm with both motors; 887 PS (652 kW) at 8,500.
    torque: [
      [0, 800], [1000, 900], [2000, 1050], [3000, 1200], [4000, 1280], [5000, 1150], [6000, 1000],
      [7000, 880], [8000, 775], [8500, 733], [9150, 660], [9400, 450],
    ],
    idleRpm: 1000,
    redlineRpm: 9150,
    launchRpm: 4500,
    // A long first gear keeps a full-throttle key press from lighting up the tyres.
    gears: [2.6, 2.05, 1.7, 1.44, 1.24, 1.09, 0.98],
    reverseGear: 2.8,
    finalDrive: 3.5,
    efficiency: 0.92,
    shiftSeconds: 0.08,
    // 345 km/h.
    topSpeed: 95.8,
  },
  look: {
    model: 'models/cars/918.glb',
    paints: [
      { name: 'GT Silver', colour: 0xb3b6b8 },
      { name: 'Guards Red', colour: 0xb3130f },
      { name: 'Racing Yellow', colour: 0xe0b81a },
      { name: 'Liquid Metal Blue', colour: 0x3a5a7a },
      { name: 'Black', colour: 0x0b0c0d },
    ],
    materials: [
      { match: /^Body_Paint/, role: 'paint' },
      { match: /^Window_Glass$/, role: 'glass', tune: { color: 0x07090a, opacity: 0.55 } },
      { match: /^Window_Glass_Red$/, role: 'glass', tune: { color: 0x5a0805, opacity: 0.45 } },
      { match: /^Glass_Bumped(_2)?$/, role: 'glass', tune: { opacity: 0.2 } },
      // Drawn fully see-through in the source.
      { match: /^Window_Glass_not_transparent$/, role: 'hidden' },
      { match: /^Tyre__Dirt_Version$/, role: 'tyre' },
      { match: /^(material_42|Rim_Screw|Disc|Metal_-_Chrome)$/, role: 'metal' },
      { match: /^(Carbon_Fiber_-_Interior|Leather|Leather_-_Dark|Fabric|Belt|Stich|Interior_Detail)/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.335, 0.98, -0.2], aim: [-0.31, 0.45, -3.4], fov: 62 },
      hood: { eye: [0, 1.0, -1.25], aim: [0, 0.75, -7], fov: 66 },
      bumper: { eye: [0, 0.4, -2.6], aim: [0, 0.4, -8], fov: 70 },
      wheel: { eye: [1.6, 0.6, 2.2], aim: [0.84, 0.4, -2], fov: 62 },
    },
    chase: { distance: 6, height: 1.7 },
    credit: {
      title: '2014 - Porsche 918 Spyder (Rigged) | Mid-Poly',
      author: 'UniBlend (https://sketchfab.com/UniBlend)',
      url: 'https://sketchfab.com/3d-models/2014-porsche-918-spyder-rigged-mid-poly-1d34d42ce58c48f49146346ff67e492d',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
