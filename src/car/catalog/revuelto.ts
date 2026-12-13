/**
 * Lamborghini Revuelto, 6.5 L V12 with three motors and an eight-speed DCT.
 * Lamborghini's 2024 digital brochure pp. 31–32: 1,015 CV combined, 1,772 kg
 * dry, 44/56 weight split. The single torque curve includes electric drive.
 * Gearing, grip and aero are estimates. The supplied widebody has extended
 * splitters, wider tracks and lower-profile tyres than the production car.
 */
import type { CarEntry } from './types';

export const REVUELTO: CarEntry = {
  spec: {
    id: 'revuelto',
    name: 'Lamborghini Revuelto',

    mass: 1772,
    yawInertia: 2250,
    wheelbase: 2.779,
    toFront: 1.556,
    toRear: 1.223,
    cgHeight: 0.39,
    halfWidth: 1.08,
    halfLength: 2.5565,
    bodyAhead: 0.27,
    track: 1.78,
    wheelRadius: 0.345,

    grip: 1.26,
    tyreStiffness: 11.5,
    tyreShape: 1.34,

    dragArea: 0.77,
    downforceArea: 0.91,
    rollingResistance: 0.014,
    brakeForce: 25500,
    brakeBias: 0.61,
    frontDrive: 0.3,
    torqueVectoring: 0.12,

    torque: [
      [0, 680], [1000, 770], [2000, 845], [3000, 895], [4000, 935], [5000, 965],
      [6000, 975], [6750, 985], [7500, 935], [8500, 835], [9250, 771], [9500, 645], [9800, 440],
    ],
    idleRpm: 950,
    redlineRpm: 9500,
    launchRpm: 4500,
    gears: [3.2, 2.28, 1.78, 1.45, 1.21, 1.05, 0.92, 0.8],
    reverseGear: 2.9,
    finalDrive: 3.72,
    efficiency: 0.92,
    shiftSeconds: 0.06,
    topSpeed: 350 / 3.6,
  },
  look: {
    model: 'models/cars/revuelto.glb',
    paints: [
      { name: 'Arancio', colour: 0xf26412 },
      { name: 'Verde', colour: 0x7cbd12 },
      { name: 'Giallo', colour: 0xf4bf17 },
      { name: 'Bianco', colour: 0xe7e7e3 },
      { name: 'Nero', colour: 0x131416 },
    ],
    materials: [
      { match: /^(Material\.072|MAT_CarpaintMain)$/, role: 'paint' },
      { match: /^Material\.087$/, role: 'glass', tune: { opacity: 0.5 } },
      { match: /^pneu/, role: 'tyre', tune: { color: 0x202122 } },
      { match: /^Rim_Texture$/, role: 'metal', tune: { color: 0x878587, roughness: 0.32 } },
      { match: /^Material\.014$/, role: 'metal', tune: { color: 0xc5230f, metalness: 0.3 } },
      { match: /^Material\.(003|045|085)$/, role: 'lamp' },
      { match: /^(Cockpit|Spokes|Stitch|Piano)$/, role: 'cabin' },
      { match: /./, role: 'trim' },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.35, 0.92, -0.32], aim: [-0.33, 0.56, -3.4], fov: 62 },
      hood: { eye: [0, 0.99, -1.36], aim: [0, 0.72, -7], fov: 66 },
      bumper: { eye: [0, 0.42, -2.94], aim: [0, 0.42, -8], fov: 70 },
      wheel: { eye: [1.68, 0.55, 2.36], aim: [0.81, 0.37, -2], fov: 62 },
    },
    chase: { distance: 6.25, height: 1.78 },
    credit: {
      title: 'Revuelto 3.0™️',
      author: 'SDC PERFORMANCE™️ (https://sketchfab.com/Lambo_SC04)',
      url: 'https://sketchfab.com/3d-models/revuelto-30tm-669d08892c9048e0897b053ab3f8e251',
      licence: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
    },
  },
};
