/**
 * Figures approximating the Toyota GR Supra GT300 (JAF-GT): 5.4 L naturally aspirated
 * 2UR-G V8, six-speed paddle-shift sequential, right-hand drive.
 *
 * Published for the GR Supra GT300 (supergt.net/teams_and_drivers/old_team?team_id=3821):
 * 2UR-G of 5,400 cc, Hewland six-speed sequential, 4.49 x 1.94 m, 330/40 R18 tyres.
 * Its weight and power are not given there: 1,300 kg and about 500 PS at 6,800 rpm are
 * borrowed from another 2UR GT300 entry (team_id=3818) and are estimates for this car.
 * Published wheelbases differ between teams (2.47 to 2.75 m); this is the model's 2.63.
 * Gear ratios, torque curve, tyres' grip, aerodynamics, brakes and top speed are estimates.
 */
import type { CarEntry } from './types';

export const SUPRA: CarEntry = {
  spec: {
    id: 'supra',
    name: 'Toyota GR Supra GT300',

    mass: 1300,
    yawInertia: 1700,
    wheelbase: 2.63,
    toFront: 1.315,
    toRear: 1.315,
    cgHeight: 0.37,
    halfWidth: 1.03,
    halfLength: 2.265,
    // The body's middle, measured from the built model.
    bodyAhead: 0.03,
    track: 1.67,
    wheelRadius: 0.351,

    grip: 1.5,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.95,
    downforceArea: 2.4,
    rollingResistance: 0.014,
    brakeForce: 20000,
    brakeBias: 0.6,
    frontDrive: 0,

    torque: [
      [0, 320], [1000, 400], [2000, 470], [3000, 520], [4000, 550], [5000, 560],
      [6000, 545], [6800, 517], [7500, 455], [7800, 300],
    ],
    idleRpm: 1100,
    redlineRpm: 7500,
    launchRpm: 4200,
    gears: [2.9, 2.12, 1.66, 1.36, 1.14, 0.96],
    reverseGear: 2.7,
    finalDrive: 3.5,
    efficiency: 0.92,
    shiftSeconds: 0.075,
    // About 281 km/h.
    topSpeed: 78,
  },
  look: {
    model: 'models/cars/supra.glb',
    // The livery is a texture, so white keeps its colours.
    paints: [{ name: 'Toyota 77', colour: 0xffffff }],
    materials: [
      { match: /^01_-_Default$/, role: 'paint' },
      { match: /^windows_int$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.16 } },
      { match: /^06_-_Default$/, role: 'glass', tune: { opacity: 0.12 } },
      { match: /^19_-_Default$/, role: 'tyre' },
      { match: /^(rims_chromes|20_-_Default)$/, role: 'metal' },
      { match: /^(03_-_Default|TailLamp)$/, role: 'lamp' },
      { match: /^(09|10|11)_-_Default$|^INT_/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    mounts: {
      cockpit: { eye: [0.39, 0.98, 0.45], aim: [0.37, 0.16, -3], fov: 62 },
      hood: { eye: [0, 1.04, -1.2], aim: [0, 0.76, -7], fov: 66 },
      bumper: { eye: [0, 0.44, -2.42], aim: [0, 0.44, -8], fov: 70 },
      wheel: { eye: [1.66, 0.62, 2.25], aim: [0.88, 0.42, -2], fov: 62 },
    },
    chase: { distance: 5.9, height: 1.74 },
    credit: {
      title: 'Toyota GR Supra GT GT300',
      author: 'kadir kandemir (https://sketchfab.com/metallicarts)',
      url: 'https://sketchfab.com/3d-models/toyota-gr-supra-gt-gt300-58efbe2b2e144d8e8edfcc0c64e55f88',
      licence: 'SKETCHFAB Standard (https://sketchfab.com/licenses)',
    },
  },
};
