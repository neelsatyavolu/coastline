/**
 * 2015 Dodge Charger SRT Hellcat in pursuit trim: 6.2 L supercharged Hemi,
 * 527 kW (707 hp) at 6,000 rpm and 881 N·m (650 lb-ft) at 4,800 rpm, ZF 8HP90
 * eight-speed with a 2.62 final drive. The 2,075 kg curb car carries a driver
 * and equipment. The roof bar trims the factory 204 mph top speed. Drag area,
 * rolling radius and driveline losses are estimates.
 */
import type { CarEntry } from './types';

export const HELLCAT: CarEntry = {
  spec: {
    id: 'hellcat',
    name: 'Charger SRT Hellcat Pursuit',

    mass: 2180,
    yawInertia: 3880,
    wheelbase: 2.96,
    toFront: 1.3,
    toRear: 1.66,
    cgHeight: 0.54,
    halfWidth: 0.96,
    halfLength: 2.55,
    bodyAhead: -0.1,
    track: 1.68,
    wheelRadius: 0.355,

    grip: 1.16,
    tyreStiffness: 10.5,
    tyreShape: 1.32,

    dragArea: 1.02,
    downforceArea: 0.12,
    rollingResistance: 0.012,
    brakeForce: 24400,
    brakeBias: 0.62,
    frontDrive: 0,

    torque: [
      [0, 420], [1000, 560], [2000, 700], [3000, 800], [4000, 860], [4800, 881], [5500, 872], [6000, 839], [6200, 800],
    ],
    idleRpm: 700,
    redlineRpm: 6200,
    launchRpm: 2800,
    gears: [4.71, 3.14, 2.1, 1.67, 1.29, 1, 0.84, 0.67],
    reverseGear: 3.3,
    finalDrive: 2.62,
    efficiency: 0.85,
    shiftSeconds: 0.16,
    topSpeed: 196 * 0.44704,
  },
  look: {
    model: 'models/cars/hellcat.glb',
    paints: [{ name: 'Pursuit livery', colour: 0xffffff }],
    materials: [
      { match: /^CAR_PAINT$/, role: 'paint' },
      { match: /^(EXT_Glass|Glass|Glass_int|Glass_int\.001|INTERNAL_glass|EXT_grillepl1)$/, role: 'glass', tune: { opacity: 0.4 } },
      { match: /^(black_30_percent_alpha|red_80_percent_alpha|Glass\.001)$/, role: 'glass', tune: { opacity: 0.3 } },
      { match: /^dueleratnik/, role: 'tyre', tune: { color: 0x1d1d20 } },
      { match: /^(Wheel_dinghyblack|Wheel_Chrome|Brake_Disc|Hub_Plastic|EXT_Chrome|CHROME)/, role: 'metal' },
      // The source tints these "paint" slots in its own game; here they are the black Nappa cabin.
      { match: /^INT_plastic_leather_wht_diff_secondary_paint$/, role: 'cabin', tune: { color: 0x1b1c1e, roughness: 0.55 } },
      { match: /third_paint$/, role: 'cabin', tune: { color: 0x232427, roughness: 0.7 } },
      { match: /^stitch_/, role: 'cabin', tune: { color: 0x3a3b3e } },
      { match: /^SKIN_01$/, role: 'cabin', tune: { color: 0x15161a } },
      { match: /^INT_Chrome$/, role: 'cabin', tune: { color: 0x4e5257, metalness: 0.7, roughness: 0.42 } },
      { match: /^(INT_|INTEXT_|srt_|dod_|key_hole|Plastic_int|red1_int)/, role: 'cabin' },
      { match: /^bar_red$/, role: 'lamp', tune: { color: 0x740b05 } },
      { match: /^bar_blue$/, role: 'lamp', tune: { color: 0x052074 } },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.37, 1.16, 0.33], aim: [-0.12, 0.58, -3], fov: 69 },
      hood: { eye: [0, 1.2, -0.98], aim: [0, 0.83, -7], fov: 66 },
      bumper: { eye: [0, 0.6, -2.5], aim: [0, 0.6, -8], fov: 70 },
      wheel: { eye: [1.55, 0.66, 2.5], aim: [0.86, 0.43, -2], fov: 62 },
    },
    chase: { distance: 6.7, height: 2.08 },
    credit: {
      title: 'DODGE CHARGER SRT (POLICE)',
      author: 'temich',
      url: 'https://sketchfab.com/3d-models/dodge-charger-srt-police-c6d52512e32d42abb89466ced4d56c1d',
      licence: 'CC-BY-NC-4.0 (http://creativecommons.org/licenses/by-nc/4.0/)',
    },
  },
};
