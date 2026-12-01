/** Figures approximating the Czinger 21C: 2.88 L twin-turbo flat-plane V8 with two front motors, seven-speed sequential. */
import type { CarEntry } from './types';

export const CZINGER: CarEntry = {
  spec: {
    id: 'czinger',
    name: 'Czinger 21C',

    mass: 1250,
    yawInertia: 1600,
    wheelbase: 2.7,
    // 45% of the weight on the front axle.
    toFront: 1.485,
    toRear: 1.215,
    cgHeight: 0.34,
    halfWidth: 1.025,
    halfLength: 2.34,
    // The body's middle, measured from the built model.
    bodyAhead: 0.249,
    track: 1.7,
    wheelRadius: 0.36,

    grip: 1.62,
    tyreStiffness: 11.5,
    tyreShape: 1.33,

    dragArea: 0.75,
    downforceArea: 2.0,
    rollingResistance: 0.013,
    brakeForce: 21500,
    brakeBias: 0.6,
    // The two front motors.
    frontDrive: 0.3,

    // The motors fill in below the turbos; 1,250 hp (920 kW) at 10,500.
    torque: [
      [0, 800], [1000, 850], [2000, 900], [3000, 1000], [4000, 1050], [5000, 1050], [6000, 1020],
      [7000, 980], [8000, 940], [9000, 900], [10000, 860], [10500, 837], [11000, 760], [11300, 500],
    ],
    idleRpm: 1200,
    redlineRpm: 11000,
    launchRpm: 5000,
    gears: [2.7, 2.15, 1.78, 1.52, 1.33, 1.19, 1.07],
    reverseGear: 2.8,
    finalDrive: 3.2,
    efficiency: 0.92,
    shiftSeconds: 0.05,
    // 432 km/h in its low-drag form.
    topSpeed: 120,
  },
  look: {
    model: 'models/cars/czinger.glb',
    paints: [
      { name: 'Ice Silver', colour: 0xb9bdc0 },
      { name: 'Czinger Red', colour: 0xa3140f },
      { name: 'Electric Blue', colour: 0x1d4fa8 },
      { name: 'Acid Yellow', colour: 0xc9b81a },
      { name: 'Black', colour: 0x0b0c0d },
    ],
    materials: [
      { match: /Paint_Material/, role: 'paint' },
      { match: /Window_Material/, role: 'glass', tune: { color: 0x07090a, opacity: 0.6 } },
      { match: /Wheel1A/, role: 'metal' },
      { match: /LightEmissiveA_Material/, role: 'lamp' },
      // Clear lens over the lamps.
      { match: /LightA_Material/, role: 'glass', tune: { opacity: 0.15 } },
      { match: /InteriorA_Material|InteriorTillingA_Material|SeatBelt_Material/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    mounts: {
      // One seat behind the other, the driver's in the middle.
      cockpit: { eye: [0, 0.98, -0.1], aim: [0, 0.45, -3.4], fov: 62 },
      hood: { eye: [0, 1.1, -1.25], aim: [0, 0.8, -7], fov: 66 },
      bumper: { eye: [0, 0.42, -2.6], aim: [0, 0.42, -8], fov: 70 },
      wheel: { eye: [1.64, 0.62, 2.25], aim: [0.86, 0.42, -2], fov: 62 },
    },
    chase: { distance: 6, height: 1.72 },
    credit: {
      title: '2021 | Czinger 21C',
      author: 'kevin (ケビン) (https://sketchfab.com/sohyalebret)',
      url: 'https://sketchfab.com/3d-models/2021-czinger-21c-4bcb4442adda4bb192ad5e0c9fc84177',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
