/** Surfaces for the walls beside and between the highway's carriageways: block courses with piers for
 * the sound walls, cast sections with joints and scuffs for the median. */
import * as THREE from 'three';
import { paintedTexture } from '../../challenges/signs';
import { hash } from '../../core/noise';
import { hazed } from '../../world/atmosphere';

const WIDE = 1024;
const TALL = 512;
/** Metres of wall one picture covers. */
const SOUND_SPAN = 6;
const MEDIAN_SPAN = 8;

const shade = (level: number, warm = 6): string => `rgb(${level + warm} ${level} ${level - warm * 2})`;

/** Dark runs of dirt from the top and splash up from the ground. */
function weather(c: CanvasRenderingContext2D, seed: number, runs: number): void {
  for (let i = 0; i < runs; i++) {
    const x = hash(seed, i) * WIDE, length = (0.15 + hash(seed + 101, i) * 0.55) * TALL;
    const run = c.createLinearGradient(0, 0, 0, length);
    run.addColorStop(0, `rgb(52 48 42 / ${0.1 + hash(seed + 202, i) * 0.16})`);
    run.addColorStop(1, 'rgb(52 48 42 / 0)');
    c.fillStyle = run;
    c.fillRect(x, 0, 4 + hash(seed + 303, i) * 22, length);
  }
  const foot = c.createLinearGradient(0, TALL, 0, TALL * 0.72);
  foot.addColorStop(0, 'rgb(48 44 36 / 0.5)');
  foot.addColorStop(1, 'rgb(48 44 36 / 0)');
  c.fillStyle = foot;
  c.fillRect(0, TALL * 0.7, WIDE, TALL * 0.3);
}

function finish(map: THREE.CanvasTexture, span: number): THREE.MeshStandardMaterial {
  map.wrapS = THREE.RepeatWrapping;
  map.repeat.set(1 / span, 1);
  map.anisotropy = 8;
  return hazed(new THREE.MeshStandardMaterial({ map, roughness: 0.92, side: THREE.DoubleSide }));
}

export function soundWallMaterial(): THREE.MeshStandardMaterial {
  const rows = 14, columns = 16;
  return finish(paintedTexture(WIDE, TALL, (c) => {
    c.fillStyle = shade(128);
    c.fillRect(0, 0, WIDE, TALL);
    const w = WIDE / columns, h = TALL / rows;
    for (let r = 1; r < rows; r++) {
      for (let k = 0; k <= columns; k++) {
        c.fillStyle = shade(166 + hash(r * 31 + 7, k % columns) * 30, 9);
        c.fillRect((k - (r % 2) / 2) * w + 1.5, r * h + 1.5, w - 3, h - 3);
      }
    }
    // A pier at each end of the picture and a capping course along the top.
    c.fillStyle = shade(186, 9);
    c.fillRect(0, 0, WIDE, h * 1.05);
    c.fillStyle = 'rgb(40 36 30 / 0.4)';
    c.fillRect(0, h * 1.05, WIDE, 5);
    c.fillStyle = shade(178, 10);
    c.fillRect(0, 0, 74, TALL);
    c.fillStyle = 'rgb(40 36 30 / 0.38)';
    c.fillRect(74, 0, 7, TALL);
    weather(c, 3, 26);
  }), SOUND_SPAN);
}

export function medianMaterial(): THREE.MeshStandardMaterial {
  return finish(paintedTexture(WIDE, TALL, (c) => {
    c.fillStyle = shade(172, 4);
    c.fillRect(0, 0, WIDE, TALL);
    for (let i = 0; i < 1400; i++) {
      c.fillStyle = `rgb(${hash(i, 5) < 0.5 ? '90 88 82' : '214 212 204'} / 0.16)`;
      c.fillRect(hash(i, 1) * WIDE, hash(i, 2) * TALL, 2 + hash(i, 3) * 7, 2 + hash(i, 4) * 5);
    }
    weather(c, 9, 20);
    // Tyre scuffs, low down.
    c.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      c.strokeStyle = `rgb(26 26 28 / ${0.12 + hash(i, 6) * 0.25})`;
      c.lineWidth = 5 + hash(i, 7) * 12;
      const x = hash(i, 8) * WIDE * 0.8, y = TALL * (0.45 + hash(i, 9) * 0.35);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + 60 + hash(i, 10) * 170, y - 6 + hash(i, 11) * 14); c.stroke();
    }
    for (const x of [0, WIDE / 2]) {
      c.fillStyle = 'rgb(34 32 28 / 0.75)';
      c.fillRect(x, 0, 6, TALL);
    }
    // A reflector on each section.
    for (const x of [WIDE * 0.25, WIDE * 0.75]) { c.fillStyle = '#ffb22e'; c.fillRect(x, TALL * 0.12, 14, 26); }
  }), MEDIAN_SPAN);
}
