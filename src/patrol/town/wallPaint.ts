/** Surfaces for the walls beside and between the highway's carriageways: block courses with piers for
 * the sound walls, cast sections with joints and scuffs for the median. */
import * as THREE from 'three';
import { paintedTexture } from '../../challenges/signs';
import { hash } from '../../core/noise';
import { hazed } from '../../world/atmosphere';
import { LEAF_GLSL } from './leafy';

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

/** Ivy over the foot of a wall in some places and up to its top in others. */
function overgrown(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const paint = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    paint.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWall;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = vec2(uv.x, position.y);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vWall;\n${LEAF_GLSL}
        float ivyWave(float x) {
          float i = floor(x), f = fract(x);
          return mix(leafHash(vec3(i, 3.0, 1.0)).x, leafHash(vec3(i + 1.0, 3.0, 1.0)).x, f * f * (3.0 - 2.0 * f));
        }`)
      .replace('#include <normal_fragment_begin>', /* glsl */ `#include <normal_fragment_begin>
        {
          // Metres up the wall it has climbed here, from nothing to all the way.
          float climb = smoothstep(0.45, 0.85, ivyWave(vWall.x / 23.0)) * 4.4;
          climb *= 0.45 + 0.75 * ivyWave(vWall.x / 2.6 + 40.0);
          climb += (ivyWave(vWall.x / 0.45 + 90.0) - 0.5) * 0.7;
          vec3 q = vec3(vWall * 7.0, 0.5);
          vec4 leaf = leafAt(q);
          float ivy = step(vWall.y + (leaf.x - 0.5) * 0.9, climb) * step(0.2, climb);
          float seen = 1.0 - smoothstep(0.4, 1.4, length(fwidth(q.xy)));
          // Clumps in light and shade, which still show from far off.
          float clumps = 0.45 + 0.75 * ivyWave(vWall.x / 0.9 + vWall.y * 1.3) * ivyWave(vWall.y / 0.7 + vWall.x * 0.31 + 200.0) + 0.12 * vWall.y;
          vec3 green = vec3(0.075, 0.135, 0.04) * clumps * mix(0.8, (0.45 + 0.9 * leaf.y) * mix(0.4, 1.15, leaf.w), seen);
          diffuseColor.rgb = mix(diffuseColor.rgb, green, ivy);
          normal = normalize(normal + (leaf.xyz - 0.5) * 1.0 * ivy * seen);
        }`);
  };
  return material;
}

export function soundWallMaterial(): THREE.MeshStandardMaterial {
  const rows = 14, columns = 16;
  return overgrown(finish(paintedTexture(WIDE, TALL, (c) => {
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
  }), SOUND_SPAN));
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
