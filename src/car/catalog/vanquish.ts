/** Figures approximating the Aston Martin Vanquish Volante: 5.2 L twin-turbo V12, eight-speed automatic. */
import type { CarEntry } from './types';

export const VANQUISH: CarEntry = {
  spec: {
    id: 'vanquish',
    name: 'Aston Martin Vanquish Volante',

    mass: 1880,
    yawInertia: 2750,
    wheelbase: 2.89,
    toFront: 1.47,
    toRear: 1.42,
    cgHeight: 0.46,
    halfWidth: 0.99,
    halfLength: 2.425,
    track: 1.64,
    wheelRadius: 0.362,

    // Wide road tyres on a heavy grand tourer: progressive, a little softer than slicks.
    grip: 1.36,
    tyreStiffness: 10,
    tyreShape: 1.32,

    dragArea: 0.74,
    downforceArea: 0.7,
    rollingResistance: 0.012,
    brakeForce: 27000,
    brakeBias: 0.6,
    frontDrive: 0,

    // 1000 Nm from 2500 to 5000 rpm, 614 kW at 6500.
    torque: [
      [0, 520], [1000, 620], [1800, 850], [2500, 1000], [5000, 1000], [5750, 960],
      [6500, 902], [7000, 800],
    ],
    idleRpm: 750,
    redlineRpm: 7000,
    launchRpm: 2800,
    gears: [5, 3.2, 2.143, 1.72, 1.314, 1, 0.822, 0.64],
    reverseGear: 3.46,
    finalDrive: 2.93,
    efficiency: 0.9,
    shiftSeconds: 0.12,
    topSpeed: 345 / 3.6,
  },
  look: {
    model: 'models/cars/vanquish.glb',
    paints: [
      { name: 'Aston racing green', colour: 0x0d3b2e },
      { name: 'Lunar white', colour: 0xe4e6e3 },
      { name: 'Onyx black', colour: 0x0a0b0d },
      { name: 'Satin silver', colour: 0x8d949a },
      { name: 'Divine red', colour: 0x6e0a10 },
      { name: 'Frosted glass blue', colour: 0x3f6f8f },
    ],
    materials: [
      { match: /^Paint_Geo$/, role: 'paint' },
      { match: /^Window_Geo$/, role: 'glass', tune: { color: 0x0a0e11, opacity: 0.34 } },
      { match: /^Tire$/, role: 'tyre' },
      { match: /^(rim_|material$)|chrome|Metalsilver/, role: 'metal' },
      // Dark, rough and seen only through the grilles.
      { match: /^Engine_Geo$/, role: 'trim', shadow: false },
      { match: /^(Interior|InteriorTillingColourZone|SeatBelt)_Geo$|^Carbon1M_Geo$/, role: 'cabin' },
      { match: /^Light/, role: 'lamp' },
      { match: /./, role: 'trim' },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.37, 1.115, 0.37], aim: [-0.35, 0.59, -3], fov: 62 },
      hood: { eye: [0, 1.16, -0.95], aim: [0, 0.86, -7], fov: 66 },
      bumper: { eye: [0, 0.46, -2.58], aim: [0, 0.46, -8], fov: 70 },
      wheel: { eye: [1.6, 0.64, 2.4], aim: [0.83, 0.44, -2], fov: 62 },
    },
    chase: { distance: 6.1, height: 1.76 },
    credit: {
      title: '2025 Aston Martin Vanquish Volante',
      author: 'SIU Car Garage (https://sketchfab.com/Game_mode)',
      url: 'https://sketchfab.com/3d-models/2025-aston-martin-vanquish-volante-70c5e0ed32534fd7a7e55e25de5bd1ff',
      licence: 'CC-BY-NC-4.0 (http://creativecommons.org/licenses/by-nc/4.0/)',
    },
  },
};
