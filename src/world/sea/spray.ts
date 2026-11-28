/** Bursts of white water thrown up as each breaker arrives. One draw call. */
import * as THREE from 'three';
import { randomStream } from '../../core/noise';
import { CHUNK_LENGTH } from '../chunkTypes';
import { ATMOSPHERE_GLSL, bindAtmosphere } from '../atmosphere';
import type { Sky } from '../sky';
import { assignSlots, emittersInChunk, type Emitter } from './emitters';
import { SURF_GLSL } from './surf';
import { seaUniforms } from './uniforms';

/** The last slot is kept for the whale. */
const SHORE_SLOTS = 40;
const SLOTS = SHORE_SLOTS + 1;
const DROPS = 140;

export interface Spray {
  readonly mesh: THREE.Mesh;
  update(carS: number, originS: number, spout: Spout | null): void;
}

/** A whale's blow: where it is in world terms and how long ago it started. */
export interface Spout {
  readonly x: number;
  readonly s: number;
  readonly age: number;
}

export function createSpray(sky: Sky): Spray {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  const random = randomStream(7717);
  const seed = new Float32Array(SLOTS * DROPS * 4);
  const slot = new Float32Array(SLOTS * DROPS);
  for (let i = 0; i < SLOTS * DROPS; i++) {
    seed.set([random(), random(), random(), random()], i * 4);
    slot[i] = Math.floor(i / DROPS);
  }
  geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
  geometry.setAttribute('slot', new THREE.InstancedBufferAttribute(slot, 1));
  geometry.instanceCount = SLOTS * DROPS;

  const places = Array.from({ length: SLOTS }, () => new THREE.Vector4());
  const lags = new Float32Array(SLOTS);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: seaUniforms.uTime, uFoamMap: seaUniforms.uFoamMap,
      uPlaces: { value: places }, uAlong: { value: lags },
      uLight: { value: sky.sunDirection }, uSunColour: { value: sky.sunColour },
    },
    vertexShader: /* glsl */ `
      ${SURF_GLSL}
      attribute vec4 seed;
      attribute float slot;
      uniform float uTime;
      uniform vec4 uPlaces[${SLOTS}];
      uniform float uAlong[${SLOTS}];
      varying vec2 vCorner;
      varying vec3 vWorld;
      varying float vAlpha;
      varying vec2 vSeed;
      varying float vDrop;
      void main() {
        // x, z, metres off shore, power
        vec4 place = uPlaces[int(slot)];
        float power = place.w;
        float along = uAlong[int(slot)];
        float cycle = surfCycle(place.z, along, uTime);
        float age = cycle * SURF_PERIOD - seed.w * 0.5;
        float life = 1.5 + seed.z * 2.0;
        bool blow = power < 0.0;
        if (blow) {
          age = place.z - seed.w * 0.7;
          life = 1.6 + seed.z * 2.2;
          power = 0.8;
        }
        if (power <= 0.0 || age < 0.0 || age > life) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        // Each wave arrives with a different force.
        float wave = floor(place.z / SURF_SPACING + uTime / SURF_PERIOD + surfLag(along));
        float force = power * (0.45 + 0.75 * fract(sin(wave * 12.9898 + slot * 4.1) * 43758.5453));
        // Heavy water in a fast central plume, a wider skirt, and fine mist.
        float plume = step(seed.x, 0.45);
        float drop = step(0.55, seed.w);
        vec3 velocity = vec3(
          (seed.y - 0.38) * mix(9.0, 4.0, plume),
          (3.0 + seed.z * seed.z * mix(8.0, 17.0, plume) + drop * 3.0 * seed.y) * force,
          (fract(seed.x * 7.31) - 0.5) * mix(14.0, 6.0, plume));
        float drag = (1.0 - exp(-age * mix(1.35, 0.8, drop))) / mix(1.35, 0.8, drop);
        vec3 p = vec3(place.x, 0.2, place.y) + velocity * drag;
        p.y -= mix(3.0, 4.6, drop) * age * age;
        p.x += (fract(seed.y * 5.17) - 0.5) * 3.5;
        p.z += (fract(seed.z * 3.77) - 0.5) * (4.0 + power * 5.0);
        // Wind carries the mist inland.
        p.x -= age * age * 0.45 * (1.0 - drop);
        if (blow) {
          // A narrow column that hangs, then drifts.
          float rise = (1.0 - exp(-age * 2.2)) / 2.2;
          p = vec3(place.x, 0.8, place.y) + vec3((seed.y - 0.5) * 2.4, 5.0 + seed.z * 11.0, (seed.x - 0.5) * 2.4) * rise;
          p.x -= age * age * 0.5;
          p.y -= age * age * 0.45;
          force = 0.8;
          drop = 0.0;
        }
        float grown = age / life;
        float size = mix(0.9 + 5.8 * grown, 0.14 + 0.5 * grown, drop) * (0.65 + 0.4 * power)
          * (0.55 + fract(seed.w * 9.13)) * (0.55 + 0.45 * force);
        if (blow) size *= 0.55;
        vec4 view = viewMatrix * vec4(p, 1.0);
        // Falling water draws out into streaks.
        view.xy += position.xy * vec2(1.0 - 0.3 * drop, 1.0 + 0.7 * drop) * size;
        gl_Position = projectionMatrix * view;
        vCorner = position.xy * 2.0;
        vWorld = p;
        vSeed = seed.xy;
        vDrop = drop;
        vAlpha = mix(0.72, 0.95, drop) * smoothstep(0.0, 0.07, age) * pow(1.0 - grown, 1.4) * smoothstep(-0.4, 1.2, p.y)
          * min(force * 1.25, 1.0) * smoothstep(3.0, 12.0, -view.z);
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE_GLSL}
      uniform sampler2D uFoamMap;
      uniform vec3 uLight;
      uniform vec3 uSunColour;
      varying vec2 vCorner;
      varying vec3 vWorld;
      varying float vAlpha;
      varying vec2 vSeed;
      varying float vDrop;
      void main() {
        float r = dot(vCorner, vCorner);
        if (r > 1.0) discard;
        // Droplet sprites break into specks; mist stays soft but ragged.
        float breakup = texture(uFoamMap, vCorner * mix(0.3, 0.62, vDrop) + vSeed * 7.0).g;
        // Two noise scales tear the edge, so no sprite reads as a round puff.
        float tatter = texture(uFoamMap, vCorner.yx * 0.17 + vSeed.yx * 3.0).b;
        float alpha = (1.0 - r) * mix((1.0 - r) * smoothstep(0.22, 0.95, breakup * 0.7 + tatter * 0.55 - r * 0.25),
          smoothstep(0.45, 0.72, breakup), vDrop) * vAlpha * 1.15;
        if (alpha < 0.006) discard;
        vec3 toSpray = normalize(vWorld - cameraPosition);
        float backlit = pow(max(dot(toSpray, uLight), 0.0), 5.0);
        vec3 colour = vec3(0.55, 0.6, 0.66) + uSunColour * (0.32 + backlit * 1.7);
        gl_FragColor = vec4(applyHaze(colour, vWorld), min(1.0, alpha * 1.05));
      }`,
  });
  bindAtmosphere(material.uniforms);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 12;

  let slots: Array<Emitter | null> = Array.from({ length: SHORE_SLOTS }, () => null);
  let lastCell = Number.NaN;
  let pending: number[] = [];

  return {
    mesh,
    update(carS, originS, spout) {
      // A negative power marks the blow, and the third value carries its age.
      if (spout) places[SHORE_SLOTS]!.set(spout.x, originS - spout.s, spout.age, -1);
      else places[SHORE_SLOTS]!.set(0, 0, 0, 0);
      const cell = Math.floor(carS / 40);
      if (cell !== lastCell) {
        lastCell = cell;
        const here = Math.floor(carS / CHUNK_LENGTH);
        const around = Array.from({ length: 8 }, (_, i) => here - 2 + i);
        // New chunks are surveyed one per frame; until then they are skipped.
        pending = around;
      }
      if (pending.length) {
        emittersInChunk(pending[0]!);
        pending = pending.slice(1);
        if (pending.length === 0) {
          const here = Math.floor(carS / CHUNK_LENGTH);
          const found = Array.from({ length: 8 }, (_, i) => emittersInChunk(here - 2 + i)).flat();
          slots = assignSlots(slots, found, carS);
        }
      }
      slots.forEach((e, i) => {
        if (!e) return void places[i]!.set(0, 0, 0, 0);
        places[i]!.set(e.x, originS - e.s, e.offshore, e.power);
        lags[i] = e.s % 7680;
      });
    },
  };
}
