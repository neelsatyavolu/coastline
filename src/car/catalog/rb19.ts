/**
 * Figures approximating the Red Bull RB19 (2023 Formula One): 1.6 L 90-degree turbo V6
 * with hybrid motors, eight-speed sequential, rear drive.
 *
 * Published: 798 kg minimum weight with the driver, 3.6 m wheelbase at most, 2 m wide
 * (2023 FIA technical regulations). Power, gear ratios, torque curve, weight spread,
 * tyres, aerodynamics and brakes are not published and are estimates; length and
 * wheelbase are the built model's.
 */
import type { CarEntry } from './types';

export const RB19: CarEntry = {
  spec: {
    id: 'rb19',
    name: 'Red Bull RB19',

    mass: 850,
    yawInertia: 1150,
    wheelbase: 3.58,
    // 45% of the weight on the front axle.
    toFront: 1.967,
    toRear: 1.613,
    cgHeight: 0.28,
    halfWidth: 1.04,
    halfLength: 2.8,
    // The body's middle, measured from the built model.
    bodyAhead: 0.47,
    track: 1.62,
    wheelRadius: 0.38,

    // Slicks and a ground-effect floor: far past any other car here.
    grip: 1.9,
    tyreStiffness: 13,
    tyreShape: 1.32,

    dragArea: 1.25,
    downforceArea: 4.2,
    rollingResistance: 0.014,
    brakeForce: 24000,
    brakeBias: 0.58,
    frontDrive: 0,

    // About 740 kW (1,000 hp) with the motor, from 10,500 rpm.
    torque: [
      [0, 380], [3000, 420], [5000, 520], [7000, 660], [8500, 720], [9500, 720], [10500, 673],
      [11500, 612], [12000, 575], [12500, 380],
    ],
    idleRpm: 3800,
    redlineRpm: 12000,
    launchRpm: 7000,
    // A long first gear keeps a full-throttle key press from lighting up the rear tyres.
    gears: [2.7, 2.15, 1.77, 1.5, 1.3, 1.15, 1.03, 0.93],
    reverseGear: 2.8,
    finalDrive: 4.4,
    efficiency: 0.93,
    shiftSeconds: 0.04,
    // 340 km/h.
    topSpeed: 94.4,
  },
  look: {
    model: 'models/cars/rb19.glb',
    // The livery is a texture, so white keeps its colours.
    paints: [{ name: 'Oracle Red Bull', colour: 0xffffff }],
    materials: [
      { match: /^Tyre$/, role: 'tyre' },
      // The whole car is one baked material: the matte team livery.
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    openCockpit: true,
    screenOnWheel: true,
    mounts: {
      cockpit: { eye: [-0.02, 0.99, -0.46], aim: [-0.01, 0.56, -3], fov: 66 },
      hood: { eye: [0, 0.98, -1.35], aim: [0, 0.68, -7], fov: 66 },
      bumper: { eye: [0, 0.38, -3.45], aim: [0, 0.38, -9], fov: 70 },
      wheel: { eye: [1.7, 0.62, 2.4], aim: [0.9, 0.42, -2], fov: 62 },
    },
    chase: { distance: 6.8, height: 1.8 },
    credit: {
      title: 'Oracle Red Bull F1 Car RB19 2023',
      author: 'Redgrund (https://sketchfab.com/redgrund)',
      url: 'https://sketchfab.com/3d-models/oracle-red-bull-f1-car-rb19-2023-e4afe46f3aab4b23a418da06fc163821',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
