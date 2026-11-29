/**
 * Figures approximating the Porsche 911 GT3 RS (992): 4.0 L flat six, seven-speed dual clutch.
 *
 * Published: 386 kW at 8,500 rpm, 465 Nm at 6,300, 9,000 rpm limit, 1,450 kg, 296 km/h,
 * 4.572 m long, 1.90 m wide, 2.457 m wheelbase, Cd 0.39
 * (auto-data.net/en/porsche-911-992-gt3-rs-4.0-525hp-pdk-46354); 860 kg of downforce at
 * 285 km/h (Porsche press kit, newsroom.porsche.com). Porsche's gear table for this car
 * was not found: the ratios and final drive are the 991.2 GT3 RS's (Porsche's 2019
 * technical specifications). Weight spread, tyres, brakes and torque curve between the
 * two published points are estimates.
 */
import type { CarEntry } from './types';

export const GT3RS: CarEntry = {
  spec: {
    id: 'gt3rs',
    name: 'Porsche 911 GT3 RS',

    mass: 1450,
    yawInertia: 1800,
    wheelbase: 2.457,
    // The real car carries about 39% on its front axle; 43% here, so that with help on
    // it turns as well as every other car and matches its published sprint.
    toFront: 1.401,
    toRear: 1.056,
    cgHeight: 0.38,
    halfWidth: 0.98,
    halfLength: 2.286,
    // The body's middle, measured from the built model.
    bodyAhead: 0.16,
    track: 1.57,
    wheelRadius: 0.367,

    // Road-legal cup tyres.
    grip: 1.45,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.82,
    downforceArea: 2.2,
    rollingResistance: 0.014,
    brakeForce: 21000,
    brakeBias: 0.6,
    frontDrive: 0,

    torque: [
      [0, 260], [900, 310], [2000, 360], [3000, 400], [4000, 420], [5000, 440], [6300, 465],
      [7000, 462], [7800, 452], [8500, 434], [9000, 400], [9300, 260],
    ],
    idleRpm: 900,
    redlineRpm: 9000,
    launchRpm: 5500,
    gears: [3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84],
    reverseGear: 3.42,
    finalDrive: 4.19,
    efficiency: 0.9,
    shiftSeconds: 0.07,
    // 296 km/h.
    topSpeed: 82.2,
  },
  look: {
    model: 'models/cars/gt3rs.glb',
    paints: [
      { name: 'Ice Grey', colour: 0xc9cdd0 },
      { name: 'Guards Red', colour: 0xb40d12 },
      { name: 'Racing Yellow', colour: 0xf0bd00 },
      { name: 'Shark Blue', colour: 0x1470c0 },
    ],
    materials: [
      { match: /carPaint\.003$/, role: 'paint' },
      { match: /glass\.004$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.3 } },
      { match: /(glass|antichrome)\.002$/, role: 'glass', tune: { opacity: 0.22 } },
      { match: /^Scene_-_Root/, role: 'tyre' },
      { match: /wheels_chrome|^amdb11_/, role: 'metal' },
      { match: /headlight_high|brakelight|taillight|led_lights/, role: 'lamp' },
      {
        match: /ID0|Interior_D|plastic\.004|upper_leather|seat_leather|carpet|int_chrome|gauges|dash_clock|symbols_(6|1\.003_0)/,
        role: 'cabin',
      },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    mounts: {
      cockpit: { eye: [-0.36, 1.14, 0.12], aim: [-0.34, 0.6, -3], fov: 62 },
      hood: { eye: [0, 1.12, -1.15], aim: [0, 0.82, -7], fov: 66 },
      bumper: { eye: [0, 0.46, -2.58], aim: [0, 0.46, -8], fov: 70 },
      wheel: { eye: [1.62, 0.62, 2.25], aim: [0.84, 0.42, -2], fov: 62 },
    },
    chase: { distance: 5.9, height: 1.76 },
    credit: {
      title: 'Porsche GT3 RS',
      author: 'Black Snow (https://sketchfab.com/BlackSnow02)',
      url: 'https://sketchfab.com/3d-models/porsche-gt3-rs-e738eae819c34d19a31dd066c45e0f3d',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
