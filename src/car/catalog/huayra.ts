/** Figures approximating the Pagani Huayra: 6.0 L twin-turbo AMG V12, seven-speed single-clutch Xtrac. */
import type { CarEntry } from './types';

export const HUAYRA: CarEntry = {
  spec: {
    id: 'huayra',
    name: 'Pagani Huayra',

    mass: 1350,
    yawInertia: 1720,
    wheelbase: 2.78,
    // 45% of the weight on the front axle.
    toFront: 1.53,
    toRear: 1.25,
    cgHeight: 0.38,
    halfWidth: 1.018,
    halfLength: 2.33,
    // The body's middle, measured from the built model.
    bodyAhead: 0.31,
    track: 1.67,
    wheelRadius: 0.355,

    // Road tyres and flaps rather than wings: less grip than the track cars.
    grip: 1.5,
    tyreStiffness: 11,
    tyreShape: 1.33,

    dragArea: 0.65,
    downforceArea: 1.2,
    rollingResistance: 0.014,
    brakeForce: 20000,
    brakeBias: 0.6,
    frontDrive: 0,

    // 1,000 Nm from 2,250 to 4,500; 730 PS (537 kW) at 5,800.
    torque: [
      [0, 500], [1000, 650], [1500, 800], [2250, 1000], [4500, 1000], [5000, 960], [5800, 884],
      [6200, 800], [6500, 700], [6700, 450],
    ],
    idleRpm: 800,
    redlineRpm: 6500,
    launchRpm: 3500,
    // A long first gear keeps a full-throttle key press from lighting up the rear tyres.
    gears: [2.6, 1.92, 1.5, 1.22, 1.02, 0.87, 0.75],
    reverseGear: 2.8,
    finalDrive: 3.09,
    efficiency: 0.92,
    // A single clutch: slower than the twin-clutch cars.
    shiftSeconds: 0.1,
    // 370 km/h.
    topSpeed: 102.8,
  },
  look: {
    model: 'models/cars/huayra.glb',
    paints: [
      { name: 'Bronzo', colour: 0x5a4632 },
      { name: 'Blu Francia', colour: 0x1b3a78 },
      { name: 'Bianco Benny', colour: 0xe9e7e1 },
      { name: 'Rosso Dubai', colour: 0x9b1410 },
      { name: 'Verde Smeraldo', colour: 0x1f4b36 },
    ],
    materials: [
      { match: /^PAG_HUAYRA_PAINT$/, role: 'paint' },
      { match: /^(pag_glass|PAG_HUAYRA_WINDOWS_2)$/, role: 'glass', tune: { color: 0x07090a, opacity: 0.55 } },
      { match: /^Scene_-_Root\.002$/, role: 'tyre' },
      { match: /^(pag_wheels_b|amdb11_)/, role: 'metal' },
      { match: /^(pag_lights|pag_taillight_L|pag_brakelight|pag_runninglight)$/, role: 'lamp' },
      { match: /^(PAG_HUAYRA_(COCKPIT|LEATHER|INTERIOR|SW)|pag_gauges|GENERIC_LCD|pag_display)/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.33, 0.92, -0.3], aim: [-0.3, 0.45, -3.5], fov: 62 },
      hood: { eye: [0, 1.08, -1.3], aim: [0, 0.8, -7], fov: 66 },
      bumper: { eye: [0, 0.42, -2.75], aim: [0, 0.42, -8], fov: 70 },
      wheel: { eye: [1.62, 0.62, 2.25], aim: [0.85, 0.42, -2], fov: 62 },
    },
    chase: { distance: 6, height: 1.72 },
    credit: {
      title: 'Pagani Huayra [Free]',
      author: 'Black Snow (https://sketchfab.com/BlackSnow02)',
      url: 'https://sketchfab.com/3d-models/pagani-huayra-free-c2d61a9f53a54a229547bb76e4b71e25',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
