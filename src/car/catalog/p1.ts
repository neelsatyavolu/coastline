/** Figures approximating the McLaren P1: 3.8 L twin-turbo V8 and electric motor, seven-speed dual clutch. */
import type { CarEntry } from './types';

export const P1: CarEntry = {
  spec: {
    id: 'p1',
    name: 'McLaren P1',

    mass: 1550,
    yawInertia: 1950,
    wheelbase: 2.67,
    // Less tail-heavy than the real car, so the body stays centred on the collision box.
    toFront: 1.39,
    toRear: 1.28,
    cgHeight: 0.39,
    halfWidth: 0.975,
    halfLength: 2.295,
    // The body's middle, measured from the built model.
    bodyAhead: 0.13,
    track: 1.615,
    wheelRadius: 0.337,

    grip: 1.58,
    tyreStiffness: 11.5,
    tyreShape: 1.32,

    dragArea: 0.95,
    downforceArea: 1.8,
    rollingResistance: 0.013,
    brakeForce: 21000,
    brakeBias: 0.6,
    frontDrive: 0,

    // The electric motor fills the bottom of the range: 900 Nm and 674 kW together.
    torque: [
      [0, 520], [1000, 640], [2000, 760], [3000, 850], [4000, 900], [5000, 900],
      [6000, 892], [7000, 880], [7500, 858], [8000, 785], [8300, 710], [8500, 500],
    ],
    idleRpm: 1000,
    redlineRpm: 8300,
    launchRpm: 4500,
    // A long first gear keeps a full-throttle key press from lighting up the rear tyres.
    gears: [2.65, 2.04, 1.63, 1.35, 1.15, 0.99, 0.86],
    reverseGear: 2.8,
    finalDrive: 3.31,
    efficiency: 0.92,
    shiftSeconds: 0.07,
    topSpeed: 97.2,
  },
  look: {
    model: 'models/cars/p1.glb',
    paints: [
      { name: 'Volcano Orange', colour: 0xd9560b },
      { name: 'Volcano Yellow', colour: 0xe3b90b },
      { name: 'Ice Silver', colour: 0xaeb4b8 },
      { name: 'Amethyst Black', colour: 0x15101c },
    ],
    materials: [
      { match: /^Carpaint$/, role: 'paint' },
      { match: /^Windows_alpha$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.34 } },
      { match: /^Clear_Glass$/, role: 'glass', tune: { opacity: 0.12 } },
      { match: /^Tyre$/, role: 'tyre' },
      { match: /^(Brake_Disk|Chrome)$/, role: 'metal' },
      { match: /^INT?_/, role: 'cabin' },
      { match: /^(Taillights|Headlights)$/, role: 'lamp' },
      { match: /./, role: 'trim' },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.32, 0.97, -0.11], aim: [-0.3, 0.43, -3], fov: 62 },
      hood: { eye: [0, 1.0, -1.3], aim: [0, 0.72, -7], fov: 66 },
      bumper: { eye: [0, 0.4, -2.5], aim: [0, 0.4, -8], fov: 70 },
      wheel: { eye: [1.62, 0.6, 2.35], aim: [0.8, 0.4, -2], fov: 62 },
    },
    chase: { distance: 5.8, height: 1.65 },
    credit: {
      title: 'Mclaren P1 | www.vecarz.com',
      author: 'vecarz (https://sketchfab.com/heynic)',
      url: 'https://sketchfab.com/3d-models/mclaren-p1-wwwvecarzcom-adae2edc721e4ce7b31c1d06a581e30a',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
