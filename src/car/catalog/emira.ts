/** Figures approximating the Lotus Emira V6: mid-mounted 3.5 L supercharged V6, six-speed manual. */
import type { CarEntry } from './types';

export const EMIRA: CarEntry = {
  spec: {
    id: 'emira',
    name: 'Lotus Emira V6',

    mass: 1450,
    yawInertia: 1800,
    wheelbase: 2.58,
    toFront: 1.35,
    toRear: 1.23,
    cgHeight: 0.43,
    halfWidth: 0.95,
    halfLength: 2.205,
    // The body's middle, measured from the built model.
    bodyAhead: 0.13,
    track: 1.615,
    wheelRadius: 0.343,

    // Light, with sticky road tyres that give a little warning before they let go.
    grip: 1.33,
    tyreStiffness: 10.5,
    tyreShape: 1.33,

    dragArea: 0.68,
    downforceArea: 0.9,
    rollingResistance: 0.012,
    brakeForce: 21000,
    brakeBias: 0.6,
    frontDrive: 0,

    // 420 Nm from 2700 to 6700 rpm, 298 kW at the top.
    torque: [
      [0, 240], [1000, 290], [2000, 375], [2700, 420], [6700, 420], [6800, 418], [7000, 360],
    ],
    idleRpm: 850,
    redlineRpm: 6800,
    launchRpm: 3800,
    gears: [3.54, 1.91, 1.41, 1.09, 0.9, 0.76],
    reverseGear: 3.83,
    finalDrive: 3.78,
    efficiency: 0.9,
    // A hand on a gear lever is slower than a paddle.
    shiftSeconds: 0.18,
    topSpeed: 290 / 3.6,
  },
  look: {
    model: 'models/cars/emira.glb',
    paints: [
      { name: 'Seneca blue', colour: 0x0f4f96 },
      { name: 'Hethel yellow', colour: 0xe8b400 },
      { name: 'Magma red', colour: 0x9a0f0f },
      { name: 'Shadow grey', colour: 0x4a4f54 },
      { name: 'Dark verdant', colour: 0x123d28 },
      { name: 'Nimbus white', colour: 0xdfe1df },
    ],
    materials: [
      { match: /MAT_Lotus_Emira_2022_Base1$/, role: 'paint' },
      { match: /MAT_Glass1$/, role: 'glass', tune: { color: 0x0a0e11, opacity: 0.26 } },
      { match: /^light_glass$/, role: 'glass', tune: { opacity: 0.18 } },
      { match: /^red_glass$/, role: 'glass', tune: { color: 0x5a0503, opacity: 0.45 } },
      // One material covers rim and tyre, so it stays as authored apart from the shine.
      { match: /Wheel2A_Material/, role: 'trim', tune: { metalness: 0.4, roughness: 0.55 } },
      { match: /Details_(Hub|Disk)/, role: 'metal' },
      { match: /Details_INT1/, role: 'cabin' },
      { match: /MAT_Lights1/, role: 'lamp' },
      { match: /./, role: 'trim' },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.33, 1.055, -0.02], aim: [-0.31, 0.58, -3.5], fov: 62 },
      hood: { eye: [0, 1.1, -1.05], aim: [0, 0.76, -7], fov: 66 },
      bumper: { eye: [0, 0.44, -2.46], aim: [0, 0.44, -8], fov: 70 },
      wheel: { eye: [1.56, 0.62, 2.22], aim: [0.82, 0.42, -2], fov: 62 },
    },
    chase: { distance: 5.6, height: 1.66 },
    credit: {
      title: '2022 Lotus Emira V6',
      author: 'Ddiaz Design (https://sketchfab.com/ddiaz-design)',
      url: 'https://sketchfab.com/3d-models/2022-lotus-emira-v6-cea1fdedebca461dabba65d3df809d9e',
      licence: 'CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)',
    },
  },
};
