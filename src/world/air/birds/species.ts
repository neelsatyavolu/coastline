/** Western gulls (flying and perched) and brown pelicans. */
import type { BirdShape, Rgb } from './birdGeometry';

const WHITE: Rgb = [0.74, 0.73, 0.7];
const MANTLE: Rgb = [0.17, 0.2, 0.25];
const BLACK: Rgb = [0.012, 0.012, 0.014];
const BEAK: Rgb = [0.75, 0.43, 0.03];
const LEG: Rgb = [0.5, 0.24, 0.2];
const BROWN: Rgb = [0.1, 0.072, 0.05];
const BROWN_DARK: Rgb = [0.032, 0.025, 0.02];
const BROWN_PALE: Rgb = [0.22, 0.18, 0.13];
const CREAM: Rgb = [0.62, 0.55, 0.38];
const BILL: Rgb = [0.3, 0.2, 0.11];

export interface Species {
  readonly shape: BirdShape;
  /** Span position where the wing starts to bend, and the length to the elbow. */
  readonly root: number;
  readonly elbow: number;
}

export const GULL: Species = {
  root: 0.055,
  elbow: 0.31,
  shape: {
    body: [
      [-0.36, 0.014, 0.002, 0.002, BEAK], [-0.29, 0.02, 0.016, 0.017, BEAK], [-0.275, 0.026, 0.034, 0.036, WHITE],
      [-0.21, 0.03, 0.048, 0.05, WHITE], [-0.14, 0.008, 0.05, 0.05, WHITE], [-0.02, 0, 0.078, 0.075, WHITE],
      [0.12, 0, 0.055, 0.052, WHITE], [0.23, 0.004, 0.022, 0.016, WHITE],
    ],
    wing: [
      [0.04, -0.12, 0.1, 0.018, MANTLE], [0.2, -0.135, 0.085, 0.02, MANTLE], [0.365, -0.145, 0.055, 0.02, MANTLE],
      [0.52, -0.09, 0.05, 0.014, MANTLE], [0.6, -0.052, 0.058, 0.01, BLACK], [0.74, 0.07, 0.092, 0.004, BLACK],
    ],
    fins: [
      { corners: [[0, 0.008, 0.17], [-0.085, 0.006, 0.34], [0.085, 0.006, 0.34]], colour: WHITE },
    ],
  },
};

export const PERCHED_GULL: Species = {
  root: 9,
  elbow: 0,
  shape: {
    body: [
      [-0.245, 0.372, 0.002, 0.002, BEAK], [-0.185, 0.385, 0.015, 0.017, BEAK], [-0.17, 0.392, 0.032, 0.036, WHITE],
      [-0.12, 0.4, 0.043, 0.047, WHITE], [-0.075, 0.34, 0.043, 0.05, WHITE], [-0.05, 0.24, 0.078, 0.1, WHITE],
      [0.04, 0.212, 0.09, 0.098, WHITE], [0.14, 0.215, 0.062, 0.062, MANTLE], [0.27, 0.205, 0.024, 0.026, MANTLE],
      [0.37, 0.2, 0.004, 0.004, BLACK],
    ],
    wing: [],
    fins: [
      // Folded wings laid along each flank, black at the tips.
      { corners: [[0.092, 0.27, -0.06], [0.078, 0.18, 0.09], [0.012, 0.25, 0.3]], colour: MANTLE },
      { corners: [[-0.092, 0.27, -0.06], [-0.078, 0.18, 0.09], [-0.012, 0.25, 0.3]], colour: MANTLE },
      { corners: [[0.092, 0.27, -0.06], [0.012, 0.25, 0.3], [0, 0.315, 0.02]], colour: MANTLE },
      { corners: [[-0.092, 0.27, -0.06], [-0.012, 0.25, 0.3], [0, 0.315, 0.02]], colour: MANTLE },
      { corners: [[0.02, 0.232, 0.24], [0.004, 0.215, 0.43], [-0.02, 0.232, 0.24]], colour: BLACK },
      { corners: [[0.0325, 0.404, -0.152], [0.034, 0.388, -0.14], [0.0325, 0.404, -0.13]], colour: BLACK },
      { corners: [[-0.0325, 0.404, -0.152], [-0.0325, 0.404, -0.13], [-0.034, 0.388, -0.14]], colour: BLACK },
      { corners: [[0.034, 0.15, 0.025], [0.024, 0, 0.012], [0.046, 0, 0.012]], colour: LEG },
      { corners: [[-0.034, 0.15, 0.025], [-0.046, 0, 0.012], [-0.024, 0, 0.012]], colour: LEG },
      { corners: [[0.035, 0.002, 0.03], [0.062, 0.002, -0.045], [0.008, 0.002, -0.045]], colour: LEG },
      { corners: [[-0.035, 0.002, 0.03], [-0.008, 0.002, -0.045], [-0.062, 0.002, -0.045]], colour: LEG },
    ],
  },
};

export const PELICAN: Species = {
  root: 0.1,
  elbow: 0.45,
  shape: {
    body: [
      [-0.78, -0.07, 0.006, 0.006, BILL], [-0.56, -0.025, 0.02, 0.034, BILL], [-0.42, 0.03, 0.03, 0.06, BILL],
      [-0.37, 0.07, 0.052, 0.058, CREAM], [-0.29, 0.07, 0.05, 0.05, CREAM], [-0.22, 0.02, 0.065, 0.075, BROWN_DARK],
      [-0.05, 0, 0.13, 0.125, BROWN], [0.18, 0, 0.11, 0.1, BROWN], [0.36, 0.012, 0.05, 0.036, BROWN_DARK],
    ],
    wing: [
      [0.08, -0.19, 0.17, 0.03, BROWN_PALE], [0.32, -0.215, 0.14, 0.036, BROWN_PALE],
      [0.55, -0.22, 0.115, 0.038, BROWN], [0.78, -0.17, 0.1, 0.028, BROWN_DARK],
      [0.95, -0.1, 0.105, 0.018, BROWN_DARK], [1.07, 0.04, 0.12, 0.008, BROWN_DARK],
    ],
    fins: [
      { corners: [[0, 0.015, 0.26], [-0.1, 0.01, 0.48], [0.1, 0.01, 0.48]], colour: BROWN_DARK },
    ],
  },
};
