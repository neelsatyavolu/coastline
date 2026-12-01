/** Figures approximating the Ferrari LaFerrari: 6.3 L V12 with the HY-KERS motor, seven-speed dual clutch. */
import type { CarEntry } from './types';

export const LAFERRARI: CarEntry = {
  spec: {
    id: 'laferrari',
    name: 'Ferrari LaFerrari',

    mass: 1585,
    yawInertia: 1900,
    wheelbase: 2.64,
    // 41% of the weight on the front axle, eased towards the middle so the body stays centred on the collision box.
    toFront: 1.425,
    toRear: 1.215,
    cgHeight: 0.37,
    halfWidth: 0.996,
    halfLength: 2.355,
    // The body's middle, measured from the built model.
    bodyAhead: 0.275,
    track: 1.66,
    wheelRadius: 0.34,

    grip: 1.6,
    tyreStiffness: 11.5,
    tyreShape: 1.33,

    dragArea: 0.7,
    // Active aero: about 360 kg at 200 km/h.
    downforceArea: 1.4,
    rollingResistance: 0.014,
    brakeForce: 22000,
    brakeBias: 0.6,
    frontDrive: 0,

    // 900 Nm with the motor's help; 963 PS (708 kW) near 9,000.
    torque: [
      [0, 600], [1000, 680], [2000, 760], [3000, 830], [4000, 880], [5000, 900], [6000, 900], [6750, 890],
      [7500, 860], [8250, 820], [9000, 787], [9250, 740], [9500, 500],
    ],
    idleRpm: 1000,
    redlineRpm: 9250,
    launchRpm: 4500,
    gears: [3.08, 2.19, 1.63, 1.29, 1.03, 0.84, 0.69],
    reverseGear: 2.8,
    finalDrive: 4.44,
    efficiency: 0.92,
    shiftSeconds: 0.05,
    // 350 km/h.
    topSpeed: 97.2,
  },
  look: {
    model: 'models/cars/laferrari.glb',
    paints: [
      { name: 'Rosso Corsa', colour: 0xa8100c },
      { name: 'Giallo Modena', colour: 0xd9a90f },
      { name: 'Nero Daytona', colour: 0x0c0d0e },
      { name: 'Bianco Avus', colour: 0xe8e8e4 },
      { name: 'Grigio Silverstone', colour: 0x6b6e70 },
    ],
    materials: [
      { match: /^Body$/, role: 'paint' },
      { match: /^Glasses$/, role: 'glass', tune: { color: 0x07090a, opacity: 0.6 } },
      { match: /^head_lights_glasses\.002$/, role: 'glass', tune: { opacity: 0.2 } },
      // Its alpha is zero in the source.
      { match: /^Seets_logo$/, role: 'hidden' },
      { match: /^tread\./, role: 'tyre' },
      { match: /^(rim|disc|visse)\.|^Disk$|^chrome0?$/, role: 'metal' },
      { match: /^(Front_headlights\.001|Rear_headlights|tail_lights|red_light)$/, role: 'lamp' },
      { match: /^(Material\.009|Interior_2\.001|Inside_stickers|seats_nuts|seat_belt_lock|material|sreerean_wheel_buttons)$/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    mounts: {
      cockpit: { eye: [-0.32, 0.97, -0.1], aim: [-0.3, 0.45, -3.4], fov: 62 },
      hood: { eye: [0, 1.05, -1.25], aim: [0, 0.8, -7], fov: 66 },
      bumper: { eye: [0, 0.4, -2.72], aim: [0, 0.4, -8], fov: 70 },
      wheel: { eye: [1.6, 0.62, 2.25], aim: [0.85, 0.42, -2], fov: 62 },
    },
    chase: { distance: 6, height: 1.72 },
    credit: {
      title: 'Ferrari Laferrari | www.vecarz.com',
      author: 'vecarz (https://sketchfab.com/heynic)',
      url: 'https://sketchfab.com/3d-models/ferrari-laferrari-wwwvecarzcom-979f7085012e4d6399f38de3f9c39012',
      licence: 'CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)',
    },
  },
};
