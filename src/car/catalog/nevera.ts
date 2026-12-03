/** Figures approximating the Rimac Nevera R: four motors, one fixed reduction each. */
import type { CarEntry } from './types';

/** Constant torque to the base speed, then constant power (1550 kW) to the limit. */
const POWER = 1550e3;
const constantPower = (rpm: number): readonly [number, number] => [rpm, Math.round(POWER / ((rpm * Math.PI) / 30))];

export const NEVERA: CarEntry = {
  spec: {
    id: 'nevera',
    name: 'Rimac Nevera R',

    mass: 2250,
    yawInertia: 2950,
    // The model's own wheelbase; the published figure is 2.75.
    wheelbase: 2.71,
    // 48% of the weight on the front axle.
    toFront: 1.41,
    toRear: 1.3,
    cgHeight: 0.38,
    halfWidth: 0.995,
    halfLength: 2.375,
    // The body's middle, measured from the built model.
    bodyAhead: 0.165,
    track: 1.69,
    wheelRadius: 0.356,

    grip: 1.6,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.9,
    downforceArea: 1.1,
    rollingResistance: 0.014,
    brakeForce: 34000,
    brakeBias: 0.62,
    frontDrive: 0.35,
    // A motor at each wheel: it turns in on the power where an axle-driven car would run wide.
    torqueVectoring: 0.3,

    torque: [[0, 2340], constantPower(6325), constantPower(8000), constantPower(10000), constantPower(12000),
      constantPower(14000), constantPower(16000), constantPower(18000), constantPower(20000)],
    idleRpm: 0,
    redlineRpm: 20000,
    launchRpm: 0,
    gears: [1],
    reverseGear: 1,
    finalDrive: 6.3,
    efficiency: 0.95,
    shiftSeconds: 0.05,
    // 412 km/h, governed.
    topSpeed: 114.4,
  },
  look: {
    model: 'models/cars/nevera.glb',
    paints: [
      { name: 'Verde Zagreb', colour: 0x22332e },
      { name: 'Rimac Blue', colour: 0x1d3f8c },
      { name: 'Guards Red', colour: 0xb3130f },
      { name: 'Silver', colour: 0xb8bcc0 },
      { name: 'Black', colour: 0x0b0c0d },
    ],
    materials: [
      { match: /Paint_Material/, role: 'paint' },
      { match: /Window_Material1$/, role: 'glass', tune: { color: 0x07090a, opacity: 0.6 } },
      { match: /^light_glass$/, role: 'glass', tune: { opacity: 0.18 } },
      { match: /^red_glass$/, role: 'glass', tune: { opacity: 0.35 } },
      { match: /Wheel1A/, role: 'metal' },
      // Grilles inside the bonnet duct and bumper shipped without their textures and read as white domes.
      { match: /GrilleAlpha/, role: 'trim', tune: { color: 0x0d0e10, metalness: 0.3, roughness: 0.7 } },
      { match: /LightA_Material/, role: 'lamp' },
      { match: /InteriorA|motteed_int|grey_Mot_Int|emiss_int/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'electric',
    mounts: {
      cockpit: { eye: [-0.38, 1.02, 0.07], aim: [-0.35, 0.45, -3.3], fov: 62 },
      hood: { eye: [0, 1.1, -1.25], aim: [0, 0.8, -7], fov: 66 },
      bumper: { eye: [0, 0.45, -2.62], aim: [0, 0.45, -8], fov: 70 },
      wheel: { eye: [1.62, 0.62, 2.25], aim: [0.85, 0.42, -2], fov: 62 },
    },
    chase: { distance: 6, height: 1.72 },
    credit: {
      title: 'Rimac Nevera R 2025 | www.vecarz.com',
      author: 'vecarz (https://sketchfab.com/heynic)',
      url: 'https://sketchfab.com/3d-models/rimac-nevera-r-2025-wwwvecarzcom-d408d2db07f7432c9e7538406298e712',
      licence: 'CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)',
    },
  },
};
