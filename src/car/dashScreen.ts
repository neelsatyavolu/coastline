/** The live display on the cockpit dash. */
import * as THREE from 'three';
import { createPatrolDash, type PatrolReport } from './patrolDash';
import type { CarSpec, DashStyle } from './catalog/types';
import { isPolice } from './catalog';

export interface DashReadout {
  readonly speed: number;
  readonly unit: string;
  readonly gear: string;
  /** 0..1 of the rev range. */
  readonly revs: number;
  readonly patrol?: PatrolReport;
}

export interface DashScreen {
  readonly texture: THREE.CanvasTexture;
  draw(readout: DashReadout): void;
}

/** What a style shows, apart from the bar of lights. */
export interface DashFigures {
  /** The big middle figure. */
  readonly big: string;
  readonly gear: string;
  /** Left and right small figures with their labels. */
  readonly left: string;
  readonly right: string;
  readonly labels: readonly [string, string];
}

const SIZE = 512;

/** Engine speed in thousands of rpm, to one decimal: `revs` is 0..1 of the redline. */
export const rpmLabel = (revs: number, redlineRpm: number): string =>
  String(Math.round((revs * redlineRpm) / 100) / 10);

export function dashFigures(style: DashStyle, { speed, unit, gear, revs }: DashReadout, spec: CarSpec): DashFigures {
  const rpm = rpmLabel(revs, spec.redlineRpm);
  if (style === 'race') return { big: gear, gear, left: String(speed), right: rpm, labels: [unit, 'rpm x1000'] };
  if (style === 'gt') return { big: String(speed), gear, left: gear, right: rpm, labels: ['gear', 'rpm x1000'] };
  // One fixed ratio: show the drive selector and how much of the power is in use.
  const selector = gear === 'R' || gear === 'N' ? gear : 'D';
  return { big: String(speed), gear: selector, left: selector, right: String(Math.round(revs * 100)), labels: [unit, '% power'] };
}

const LIGHTS = 12;
const lightColour = (i: number, style: DashStyle): string =>
  style === 'electric' ? '#3fc8ff' : i < 7 ? '#38e06a' : i < 10 ? '#ffb326' : '#ff3b2f';

export function createDashScreen(style: DashStyle, spec: CarSpec): DashScreen {
  if (isPolice(spec.id)) return createPatrolDash(spec);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  let last = '';

  const text = (value: string, x: number, y: number, size: number, colour = '#fff', weight = 600): void => {
    context.fillStyle = colour;
    context.font = `${weight} ${size}px "Barlow Semi Condensed", sans-serif`;
    context.fillText(value, x, y);
  };

  return {
    texture,
    draw(readout) {
      const lit = Math.round(Math.max(0, Math.min(1, readout.revs)) * LIGHTS);
      const key = `${readout.speed}|${readout.gear}|${lit}|${readout.unit}|${rpmLabel(readout.revs, spec.redlineRpm)}`;
      if (key === last) return;
      last = key;
      const figures = dashFigures(style, readout, spec);
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.fillStyle = '#000';
      context.fillRect(0, 0, SIZE, SIZE);
      // The models map this texture upside down.
      context.setTransform(1, 0, 0, -1, 0, SIZE);
      for (let i = 0; i < LIGHTS; i++) {
        context.fillStyle = i < lit ? lightColour(i, style) : '#1c242a';
        context.fillRect(44 + i * 36, 122, 28, style === 'race' ? 30 : 14);
      }
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      const bigSize = style === 'race' ? 170 : 150;
      text(figures.big, SIZE / 2, 268, bigSize);
      text(figures.left, 106, 262, 66);
      text(figures.right, 406, 262, 66);
      text(figures.labels[0], 106, 316, 28, '#8fa4ac', 500);
      text(figures.labels[1], 406, 316, 28, '#8fa4ac', 500);
      if (style !== 'race') text(readout.unit, SIZE / 2, 350, 28, '#8fa4ac', 500);
      context.fillStyle = style === 'electric' ? '#0d5c7a' : '#123c9c';
      context.fillRect(44, 372, 424, 36);
      text('Coastline', SIZE / 2, 391, 28, '#fff', 500);
      texture.needsUpdate = true;
    },
  };
}
