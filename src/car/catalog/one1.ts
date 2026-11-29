/** Figures approximating the Koenigsegg One:1: 5.0 L twin-turbo V8, seven-speed dual clutch. */
import type { CarEntry } from './types';

export const ONE1: CarEntry = {
  spec: {
    id: 'one1',
    name: 'Koenigsegg One:1',

    mass: 1360,
    yawInertia: 1650,
    // The model's own wheelbase (owner's ruling); the published figure is 2.66.
    wheelbase: 2.755,
    // 44% of the weight on the front axle.
    toFront: 1.543,
    toRear: 1.212,
    cgHeight: 0.36,
    halfWidth: 1.03,
    halfLength: 2.25,
    // The body's middle, measured from the built model.
    bodyAhead: 0.27,
    track: 1.79,
    wheelRadius: 0.335,

    grip: 1.55,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.75,
    // About 610 kg at 260 km/h.
    downforceArea: 1.9,
    rollingResistance: 0.014,
    brakeForce: 22000,
    brakeBias: 0.6,
    frontDrive: 0,

    torque: [
      [0, 500], [1000, 600], [2000, 850], [3000, 1050], [4000, 1200], [5000, 1300], [6000, 1371],
      [7000, 1340], [7500, 1273], [8250, 1100], [8600, 850],
    ],
    idleRpm: 1000,
    redlineRpm: 8250,
    launchRpm: 4500,
    gears: [3.0, 2.2, 1.7, 1.37, 1.13, 0.95, 0.83],
    reverseGear: 2.8,
    finalDrive: 2.9,
    efficiency: 0.92,
    shiftSeconds: 0.07,
    // 420 km/h, governed; seventh runs out at about 433.
    topSpeed: 116.7,
  },
  look: {
    model: 'models/cars/one1.glb',
    // The livery is a texture (white, carbon and orange), so white keeps it.
    paints: [
      { name: 'Launch livery', colour: 0xffffff },
      { name: 'Crystal Silver', colour: 0xc2c7cc },
      { name: 'Frost Blue', colour: 0x9fb8e0 },
      { name: 'Graphite', colour: 0x6a6d70 },
    ],
    materials: [
      { match: /^KOP_Body_Shd$/, role: 'paint' },
      { match: /^KOP_Glass$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.55 } },
      { match: /^KOP_HeadGlass$/, role: 'glass', tune: { opacity: 0.14 } },
      { match: /^KOP_Headliner$/, role: 'cabin', tune: { noMap: true, color: 0x1a1a1c } },
      { match: /^KOP_Tyre_Shd$/, role: 'tyre' },
      { match: /^KOP_(Rims|DiskBrake)_Shd$/, role: 'metal' },
      { match: /^KOP_(Cockpit|Seats|InCarbonFiber)_Shd$/, role: 'cabin' },
      { match: /^KOP_Emissive_Shd$/, role: 'lamp' },
      { match: /^KOP_(TailGlass|SteelLens|Slats)$/, role: 'trim', shadow: false },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    mounts: {
      cockpit: { eye: [-0.33, 0.92, -0.17], aim: [-0.31, 0.41, -3.4], fov: 62 },
      hood: { eye: [0, 1.08, -1.2], aim: [0, 0.78, -7], fov: 66 },
      bumper: { eye: [0, 0.42, -2.6], aim: [0, 0.42, -8], fov: 70 },
      wheel: { eye: [1.66, 0.6, 2.2], aim: [0.88, 0.4, -2], fov: 62 },
    },
    chase: { distance: 5.9, height: 1.68 },
    credit: {
      title: 'Koenigsegg One Pro',
      author: 'Head to Turbosquid - Allay Design (https://sketchfab.com/Alister.Dsa)',
      url: 'https://sketchfab.com/3d-models/koenigsegg-one-pro-26d50f742f3241f5a36081d93205c764',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
