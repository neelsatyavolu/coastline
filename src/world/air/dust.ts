/**
 * Pollen and dust hanging in the evening air. Motes live in a box that repeats
 * around the camera and only really show when they are lit from behind.
 */
import * as THREE from 'three';
import { randomStream } from '../../core/noise';

const COUNT = 900;
/** Box size; its length divides the render origin step so rebasing is invisible. */
const BOX = [48, 12, 48] as const;

export interface Dust {
  readonly points: THREE.Points;
  update(time: number, speed: number, pixelHeight: number): void;
}

export function createDust(sunDisc: THREE.Vector3, sunDirection: THREE.Vector3): Dust {
  const random = randomStream(4421);
  const seeds = new Float32Array(COUNT * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
  geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Add the light but leave alpha alone: post-processing reads it as the sky mask.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    uniforms: {
      uTime: { value: 0 }, uPixels: { value: 900 }, uStrength: { value: 1 },
      uSun: { value: sunDisc.clone().lerp(sunDirection, 0.35).normalize() },
    },
    vertexShader: /* glsl */ `
      attribute vec4 seed;
      uniform float uTime;
      uniform float uPixels;
      uniform vec3 uSun;
      varying float vLight;
      void main() {
        vec3 box = vec3(${BOX[0]}.0, ${BOX[1]}.0, ${BOX[2]}.0);
        vec3 drift = vec3(0.55, 0.05, 0.3) * (0.4 + seed.w);
        vec3 wander = vec3(sin(uTime * 0.7 + seed.w * 40.0), sin(uTime * 0.9 + seed.x * 40.0),
          cos(uTime * 0.6 + seed.y * 40.0)) * 0.35;
        vec3 home = seed.xyz * box + drift * uTime + wander;
        vec3 offset = mod(home - cameraPosition + box * 0.5, box) - box * 0.5;
        vec4 view = viewMatrix * vec4(cameraPosition + offset, 1.0);
        gl_Position = projectionMatrix * view;
        float range = length(offset);
        float facing = max(dot(offset / max(range, 0.001), uSun), 0.0);
        float near = smoothstep(2.2, 5.0, range) * (1.0 - smoothstep(13.0, 23.0, range));
        float twinkle = 0.65 + 0.35 * sin(uTime * (1.2 + seed.x * 2.0) + seed.z * 30.0);
        vLight = near * twinkle * (0.012 + pow(facing, 4.0) * 0.8);
        // A few larger seeds and flecks among the fine dust.
        float size = seed.w > 0.94 ? 0.036 : 0.01 + seed.w * 0.012;
        float pixels = size * uPixels * projectionMatrix[1][1] * 0.5 / max(-view.z, 0.1);
        gl_PointSize = clamp(pixels, 1.0, 9.0);
        // A speck too small to draw fades out; left at full light it reads as a dead pixel.
        vLight *= smoothstep(0.8, 3.0, pixels);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      varying float vLight;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float soft = max(0.0, 1.0 - dot(p, p));
        gl_FragColor = vec4(vec3(2.4, 1.55, 0.72) * soft * soft * vLight * uStrength, 1.0);
      }`,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  // After the sky, so that additive motes also show against it.
  points.renderOrder = 20;

  return {
    points,
    update(time, speed, pixelHeight) {
      material.uniforms.uTime!.value = time;
      material.uniforms.uPixels!.value = pixelHeight;
      // At speed the motes would only read as noise.
      material.uniforms.uStrength!.value = 1 - 0.65 * THREE.MathUtils.smoothstep(speed, 12, 55);
    },
  };
}
