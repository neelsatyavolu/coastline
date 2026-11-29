/** Figures approximating the McLaren W1: 4.0 L twin-turbo flat-plane V8 and electric motor, eight-speed dual clutch. */
import type { CarEntry } from './types';

export const W1: CarEntry = {
  spec: {
    id: 'w1',
    name: 'McLaren W1',

    mass: 1500,
    yawInertia: 1880,
    wheelbase: 2.68,
    // Less tail-heavy than the real car, so the body stays centred on the collision box.
    toFront: 1.39,
    toRear: 1.29,
    cgHeight: 0.38,
    halfWidth: 1.035,
    halfLength: 2.32,
    // The body's middle, measured from the built model.
    bodyAhead: 0.155,
    track: 1.643,
    wheelRadius: 0.346,

    // Active aero and the newest tyres: the most grip, above all at speed.
    grip: 1.64,
    tyreStiffness: 12,
    tyreShape: 1.32,

    dragArea: 1.4,
    downforceArea: 2.6,
    rollingResistance: 0.013,
    brakeForce: 21500,
    brakeBias: 0.6,
    frontDrive: 0,

    // 1340 Nm with the motor's help, 938 kW near 8500.
    torque: [
      [0, 640], [1000, 800], [2000, 1010], [3000, 1180], [4000, 1300], [4500, 1340], [5500, 1325],
      [6500, 1260], [7500, 1165], [8500, 1054], [9200, 900], [9400, 620],
    ],
    idleRpm: 1000,
    redlineRpm: 9200,
    launchRpm: 4500,
    // A long first gear keeps a full-throttle key press from lighting up the rear tyres.
    gears: [2.3, 1.93, 1.66, 1.45, 1.29, 1.16, 1.06, 0.98],
    reverseGear: 2.8,
    finalDrive: 3.31,
    efficiency: 0.92,
    shiftSeconds: 0.06,
    topSpeed: 97.2,
  },
  look: {
    model: 'models/cars/w1.glb',
    paints: [
      { name: 'Papaya Orange', colour: 0xe84e02 },
      { name: 'Silica White', colour: 0xd9dbd8 },
      { name: 'Volcanic Yellow', colour: 0xe0b400 },
      { name: 'Onyx Black', colour: 0x0b0c0e },
    ],
    materials: [
      { match: /Paint_Material1$/, role: 'paint' },
      { match: /Window_Material1$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.28 } },
      { match: /^light_glass$/, role: 'glass', tune: { opacity: 0.14 } },
      // Tyre, rim and disc share this one material.
      { match: /Wheel1A_3D_3DWheel1A/, role: 'trim', tune: { roughness: 0.55, envMapIntensity: 0.7 } },
      { match: /(InteriorA|GrilleNoAlpha[789]A|GrilleAlphaTest6A)_Material1$/, role: 'cabin' },
      { match: /(LightA_Material1|^red_glass)$/, role: 'lamp' },
      { match: /./, role: 'trim' },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.3, 0.91, -0.09], aim: [-0.28, 0.45, -3], fov: 62 },
      hood: { eye: [0, 0.99, -1.3], aim: [0, 0.71, -7], fov: 66 },
      bumper: { eye: [0, 0.4, -2.55], aim: [0, 0.4, -8], fov: 70 },
      wheel: { eye: [1.66, 0.6, 2.36], aim: [0.82, 0.4, -2], fov: 62 },
    },
    chase: { distance: 5.85, height: 1.65 },
    credit: {
      title: '2025 McLaren W1',
      author: 'Ddiaz Design (https://sketchfab.com/ddiaz-design)',
      url: 'https://sketchfab.com/3d-models/2025-mclaren-w1-519ee6f9089b4d548cd4384ef159f62e',
      licence: 'CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)',
    },
  },
};
