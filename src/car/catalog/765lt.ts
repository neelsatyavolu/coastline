/** Figures approximating the McLaren 765LT: 4.0 L twin-turbo flat-plane V8, seven-speed dual clutch. */
import type { CarEntry } from './types';

export const LT765: CarEntry = {
  spec: {
    id: '765lt',
    name: 'McLaren 765LT',

    mass: 1415,
    yawInertia: 1750,
    wheelbase: 2.67,
    // Less tail-heavy than the real car, so the body stays centred on the collision box.
    toFront: 1.39,
    toRear: 1.28,
    cgHeight: 0.38,
    halfWidth: 0.965,
    halfLength: 2.3,
    // The body's middle, measured from the built model.
    bodyAhead: 0.14,
    track: 1.637,
    wheelRadius: 0.339,

    // The lightest and most track-bred of the three: more grip, quicker to turn.
    grip: 1.6,
    tyreStiffness: 12,
    tyreShape: 1.32,

    dragArea: 1,
    downforceArea: 2,
    rollingResistance: 0.013,
    brakeForce: 20500,
    brakeBias: 0.6,
    frontDrive: 0,

    // 800 Nm from the middle of the range, 563 kW at 7500.
    torque: [
      [0, 260], [1000, 370], [2000, 520], [3000, 680], [4000, 755], [5000, 792], [5500, 800],
      [6000, 795], [6500, 780], [7000, 755], [7500, 717], [8100, 625], [8300, 430],
    ],
    idleRpm: 950,
    redlineRpm: 8100,
    launchRpm: 4200,
    gears: [2.75, 2.12, 1.7, 1.41, 1.2, 1.04, 0.92],
    reverseGear: 2.8,
    finalDrive: 3.31,
    efficiency: 0.92,
    shiftSeconds: 0.065,
    topSpeed: 91.7,
  },
  look: {
    model: 'models/cars/765lt.glb',
    paints: [
      { name: 'Memphis Red', colour: 0x9c0b0b },
      { name: 'Ceramic Grey', colour: 0x8b9092 },
      { name: 'Papaya Spark', colour: 0xe25a04 },
      { name: 'Burton Blue', colour: 0x0b2f7c },
    ],
    materials: [
      { match: /Paint_Material$/, role: 'paint' },
      { match: /Window_Material$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.28 } },
      // Tyre, rim and disc share this one material.
      { match: /Wheel1D_Material$/, role: 'trim', tune: { roughness: 0.55, envMapIntensity: 0.7 } },
      { match: /(InteriorA|SeatBelt|Carbon1M|Grille6A)_Material$/, role: 'cabin' },
      { match: /LightA_Material$/, role: 'lamp' },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    mounts: {
      cockpit: { eye: [-0.32, 0.96, -0.15], aim: [-0.3, 0.43, -3], fov: 62 },
      hood: { eye: [0, 1.0, -1.3], aim: [0, 0.72, -7], fov: 66 },
      bumper: { eye: [0, 0.4, -2.52], aim: [0, 0.4, -8], fov: 70 },
      wheel: { eye: [1.63, 0.6, 2.35], aim: [0.8, 0.4, -2], fov: 62 },
    },
    chase: { distance: 5.8, height: 1.65 },
    credit: {
      title: '2022 McLaren 765LT',
      author: 'Ddiaz Design (https://sketchfab.com/ddiaz-design)',
      url: 'https://sketchfab.com/3d-models/2022-mclaren-765lt-7c1940823fe94e05b7ced7de8ff9fe48',
      licence: 'CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)',
    },
  },
};
