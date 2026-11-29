/** Figures approximating the Mercedes-AMG GT3: 6.2 L V8, six-speed sequential. */
import type { CarEntry } from './types';

export const GT3: CarEntry = {
  spec: {
    id: 'gt3',
    name: 'Mercedes-AMG GT3',

    mass: 1380,
    yawInertia: 1750,
    wheelbase: 2.63,
    toFront: 1.35,
    toRear: 1.28,
    cgHeight: 0.38,
    halfWidth: 1.02,
    halfLength: 2.32,
    track: 1.725,
    wheelRadius: 0.35,

    // Slick tyres, forgiving past the limit so slides can be caught.
    grip: 1.5,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.95,
    downforceArea: 2.5,
    rollingResistance: 0.014,
    brakeForce: 21000,
    brakeBias: 0.6,
    frontDrive: 0,

    torque: [
      [0, 330], [1100, 430], [2000, 525], [3000, 592], [4000, 640], [5000, 655],
      [5800, 635], [6500, 600], [7000, 562], [7500, 505], [8200, 330],
    ],
    idleRpm: 1100,
    redlineRpm: 7500,
    launchRpm: 4200,
    gears: [2.9, 2.12, 1.66, 1.36, 1.14, 0.96],
    reverseGear: 2.7,
    finalDrive: 3.55,
    efficiency: 0.92,
    shiftSeconds: 0.075,
    // Where top gear meets the redline, so the rev limiter acts first.
    topSpeed: 80.65,
  },
  look: {
    model: 'models/cars/gt3.glb',
    // The livery is a texture, so white keeps its colours.
    paints: [{ name: 'Red Bull Racing', colour: 0xffffff }],
    materials: [
      { match: /Livery/, role: 'paint' },
      { match: /Vehicle_Windows/, role: 'glass', tune: { color: 0x07080a, opacity: 0.62 } },
      { match: /Lights_Glass/, role: 'glass', tune: { opacity: 0.16 } },
      { match: /windows_Glass/, role: 'glass' },
      // Seen only down the vents, where its bright parts read as stray pink shapes.
      {
        match: /Engine_Components_Inst/, role: 'trim', shadow: false,
        tune: { noMap: true, color: 0x050506, metalness: 0, roughness: 0.9, envMapIntensity: 0.1 },
      },
      { match: /Tyre/, role: 'tyre' },
      // The model's second monitor shipped without a material; make it a dark screen.
      {
        match: /^WorldGridMaterial$/, role: 'trim', shadow: false,
        tune: { color: 0x05070a, metalness: 0, roughness: 0.22, envMapIntensity: 0.35 },
      },
      { match: /Rim/, role: 'metal' },
      { match: /Interior|Cockpit_Console|Normalmap_(Seat|Cockpit|Interior|Steering|Pedals)|Net_|stitches|Steering_Wheel/, role: 'cabin' },
      { match: /Exterior|Grille/, role: 'trim' },
      { match: /Lights|Interactive_Lights/, role: 'lamp' },
      { match: /./, role: 'trim', shadow: false },
    ],
    dash: 'race',
    mounts: {
      cockpit: { eye: [-0.36, 1.02, 0.51], aim: [-0.33, 0.43, -3], fov: 62 },
      // Ahead of the open bonnet vent, which is only a dark hole from above.
      hood: { eye: [0, 1.15, -1.34], aim: [0, 0.82, -7], fov: 66 },
      bumper: { eye: [0, 0.46, -2.5], aim: [0, 0.46, -8], fov: 70 },
      // The wheel camera picks its own distance out from the car (camera/wheelMount.ts).
      wheel: { eye: [1.62, 0.62, 2.25], aim: [0.85, 0.42, -2], fov: 62 },
    },
    chase: { distance: 5.9, height: 1.72 },
    credit: {
      title: 'Mercedes-AMG GT3 Red Bull Racing',
      author: 'VTX (https://sketchfab.com/VTX_car)',
      url: 'https://sketchfab.com/3d-models/mercedes-amg-gt3-red-bull-racing-035f061cb6624effbc483d5f9b5ecaba',
      licence: 'CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)',
    },
  },
};
