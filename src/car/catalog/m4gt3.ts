/**
 * Figures approximating the BMW M4 GT3: 3.0 L twin-turbo straight-six, six-speed sequential.
 *
 * Published: up to 590 PS (434 kW) set by balance of performance, 1,300 kg class,
 * 2.917 m wheelbase, 5.02 m long, 2.04 m wide (bmw-m.com M4 GT3). Not published and
 * estimated: the torque curve, gear ratios, rev limit, weight spread, tyres,
 * aerodynamics, brakes, top speed.
 */
import type { CarEntry } from './types';

export const M4GT3: CarEntry = {
  spec: {
    id: 'm4gt3',
    name: 'BMW M4 GT3',

    mass: 1370,
    yawInertia: 1950,
    wheelbase: 2.91,
    // Front engine set far back: close to even.
    toFront: 1.48,
    toRear: 1.43,
    cgHeight: 0.38,
    halfWidth: 1.03,
    halfLength: 2.51,
    // The splitter overhangs less than the diffuser and wing.
    bodyAhead: -0.15,
    track: 1.66,
    wheelRadius: 0.355,

    grip: 1.51,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.98,
    downforceArea: 2.5,
    rollingResistance: 0.014,
    brakeForce: 21000,
    brakeBias: 0.6,
    frontDrive: 0,

    torque: [
      [0, 320], [1100, 420], [2500, 570], [3500, 670], [4500, 700], [5500, 680],
      [6000, 650], [6500, 625], [7000, 570], [7300, 500], [7700, 330],
    ],
    idleRpm: 1050,
    redlineRpm: 7200,
    launchRpm: 4200,
    gears: [2.9, 2.12, 1.66, 1.36, 1.14, 0.96],
    reverseGear: 2.7,
    finalDrive: 3.45,
    efficiency: 0.92,
    shiftSeconds: 0.07,
    // About 285 km/h.
    topSpeed: 79.5,
  },
  look: {
    model: 'models/cars/m4gt3.glb',
    // The livery is a texture, so white keeps its colours.
    paints: [{ name: 'Team WRT 46', colour: 0xffffff }],
    materials: [
      { match: /^BODY$/, role: 'paint', tune: { metalness: 0.1, roughness: 0.4, envMapIntensity: 0.8 } },
      { match: /^WINDOWS$/, role: 'glass', tune: { color: 0x07090b, opacity: 0.14 } },
      { match: /^LENSES$/, role: 'glass', tune: { opacity: 0.16 } },
      { match: /^TIRE$/, role: 'tyre' },
      { match: /^WHEEL$/, role: 'metal' },
      { match: /^GLASS$/, role: 'lamp' },
      { match: /^(INSIDE|INTERIOR)$/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'race',
    mounts: {
      cockpit: { eye: [-0.39, 1.07, 0.38], aim: [-0.37, 0.46, -3], fov: 62 },
      hood: { eye: [0, 1.12, -1.0], aim: [0, 0.8, -7], fov: 66 },
      bumper: { eye: [0, 0.44, -2.8], aim: [0, 0.44, -8], fov: 70 },
      wheel: { eye: [1.66, 0.62, 2.4], aim: [0.88, 0.42, -2], fov: 62 },
    },
    chase: { distance: 6.2, height: 1.76 },
    credit: {
      title: 'BMW M4 GT3 | www.vecarz.com',
      author: 'vecarz (https://sketchfab.com/heynic)',
      url: 'https://sketchfab.com/3d-models/bmw-m4-gt3-wwwvecarzcom-f3f82f01759a473b8e5110a628582658',
      licence: 'CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)',
    },
  },
};
