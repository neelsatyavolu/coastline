/** Figures approximating the Aston Martin Valkyrie: 6.5 L Cosworth V12 with a hybrid motor, seven-speed single clutch. */
import type { CarEntry } from './types';

export const VALKYRIE: CarEntry = {
  spec: {
    id: 'valkyrie',
    name: 'Aston Martin Valkyrie',

    mass: 1355,
    yawInertia: 1690,
    wheelbase: 2.77,
    // 45% of the weight on the front axle.
    toFront: 1.524,
    toRear: 1.246,
    cgHeight: 0.33,
    halfWidth: 0.983,
    halfLength: 2.25,
    // The body's middle, measured from the built model.
    bodyAhead: 0.209,
    // The rear hubs sit 11 cm closer together than the front ones.
    track: 1.64,
    wheelRadius: 0.35,

    // Venturi tunnels under the floor: the most downforce of any road car here.
    grip: 1.68,
    tyreStiffness: 12,
    tyreShape: 1.32,

    dragArea: 0.95,
    // About 1,100 kg at 250 km/h.
    downforceArea: 3.2,
    rollingResistance: 0.014,
    brakeForce: 23000,
    brakeBias: 0.6,
    frontDrive: 0,

    // 900 Nm with the motor's help; 1,160 PS (853 kW) at 10,500.
    torque: [
      [0, 560], [1000, 620], [2000, 700], [3000, 760], [4000, 810], [5000, 860], [6000, 900], [7000, 900],
      [8000, 880], [9000, 850], [10000, 800], [10500, 776], [11100, 700], [11400, 480],
    ],
    idleRpm: 1500,
    redlineRpm: 11100,
    launchRpm: 6000,
    // A long first gear keeps a full-throttle key press from lighting up the rear tyres.
    gears: [2.6, 2.1, 1.76, 1.5, 1.31, 1.17, 1.06],
    reverseGear: 2.8,
    finalDrive: 3.6,
    efficiency: 0.92,
    shiftSeconds: 0.07,
    // 350 km/h.
    topSpeed: 97.2,
  },
  look: {
    model: 'models/cars/valkyrie.glb',
    // The livery is a texture, so white keeps its colours.
    paints: [{ name: 'Teal and Lime', colour: 0xffffff }],
    materials: [
      { match: /^(Shell_t|Door_t)$/, role: 'paint' },
      { match: /^Lamp_glass_t$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.45 } },
      { match: /^Tyre_F_L_t$/, role: 'tyre' },
      { match: /^(Tires_F_L_t|Tires_F_L_M_t|Brake_pads_F_L1)$/, role: 'metal' },
      { match: /^Lamp_[ms]_t$/, role: 'lamp' },
      { match: /^(Inside_|Seat_t|Belt_t|Steering_Wheel_)/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    screenOnWheel: true,
    mounts: {
      cockpit: { eye: [-0.22, 0.88, -0.2], aim: [-0.2, 0.42, -3.4], fov: 62 },
      hood: { eye: [0, 1.05, -1.2], aim: [0, 0.78, -7], fov: 66 },
      bumper: { eye: [0, 0.38, -2.55], aim: [0, 0.38, -8], fov: 70 },
      wheel: { eye: [1.6, 0.6, 2.2], aim: [0.85, 0.4, -2], fov: 62 },
    },
    chase: { distance: 6, height: 1.65 },
    credit: {
      title: 'Aston Martin Valkyrie',
      author: 'chiwei (https://sketchfab.com/chiwei2333)',
      url: 'https://sketchfab.com/3d-models/aston-martin-valkyrie-1ffd7998ae1f4b8ba5a74d8a74b598e2',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
