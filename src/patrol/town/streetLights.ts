/** Street lamps, and the pools of light they throw on the ground after dark. */
import * as THREE from 'three';
import { smoothstep } from '../../core/math';
import { atmosphere, hazed } from '../../world/atmosphere';
import { lens } from '../../world/conditions/lens';
import type { Breakables } from './breakables';
import { createFallen, type Fallen } from './fallen';
import { nearestRoad } from './ground';
import { PROFILES, type Town } from './layout';
import { mouthFinder } from './mouths';
import { Builder, livery, LIVERY, PART } from './parts';
import { sampleAt } from './path';
import type { Instanced } from './rings';

const POLE = 0x4a5256;
/** Height of a lamp's glass above the ground. */
const GLASS = 9.4;
/** The nearest lamps to the camera are real lights, so cars and houses under them are lit too. */
const REAL = 6;
/** Metres over which a real light hands over to its painted pool as another lamp comes nearer. */
const HANDOVER = 18;
const CANDELA = 420;
/** Posts further off than this are a simpler shape. */
const NEAR_POST = 260;
/** Radius of the pool under a lamp, m: enough for pools to meet along a side street, where lamps are 40 m apart. */
const POOL = 28;
/** Distance from the foot at which the light has fallen to about a third, m. */
const REACH = 9;
/** How much brighter than moonlight the ground is under a lamp. */
const GAIN = 32;
const WARM = new THREE.Color(1, 0.74, 0.44);

/** A tapered post with a curved arm over the road (+Z) and a flat lamp head. */
function lampPost(arms: readonly (1 | -1)[], dead = false): THREE.BufferGeometry {
  const b = new Builder();
  b.box(-0.2, 0.2, 0, 0.7, -0.2, 0.2, PART.steel, POLE);
  b.box(-0.1, 0.1, 0.7, 8.6, -0.1, 0.1, PART.steel, POLE);
  for (const way of arms) {
    let y = 8.5, z = 0;
    for (const [ny, nz] of [[9.1, 0.5], [9.4, 1.3], [9.5, 2.5]] as const) {
      const quad = (x: number, a: number, c: number): [number, number, number] => [x, a, c * way];
      for (const x of [-0.06, 0.06]) {
        const p = [quad(x, y, z), quad(x, ny, nz), quad(x, ny + 0.12, nz), quad(x, y + 0.14, z)];
        b.poly((x > 0) === (way > 0) ? p.reverse() : p, PART.steel, POLE);
      }
      const under = [quad(-0.06, y, z), quad(-0.06, ny, nz), quad(0.06, ny, nz), quad(0.06, y, z)];
      b.poly(way > 0 ? under.reverse() : under, PART.steel, POLE);
      y = ny;
      z = nz;
    }
    const z0 = way > 0 ? 2.3 : -3.5, z1 = z0 + 1.2;
    b.box(-0.24, 0.24, 9.46, 9.62, z0, z1, PART.steel, POLE);
    b.poly([[-0.2, 9.45, z0 + 0.08], [0.2, 9.45, z0 + 0.08], [0.2, 9.45, z1 - 0.08], [-0.2, 9.45, z1 - 0.08]], dead ? PART.steel : PART.lamp, dead ? POLE : 0xffe0ae);
  }
  return b.build();
}

/** The same lamp far off, where the post is a pixel wide. */
function farLampPost(arms: readonly (1 | -1)[]): THREE.BufferGeometry {
  const b = new Builder();
  b.box(-0.1, 0.1, 0, 9.4, -0.1, 0.1, PART.steel, POLE, 'xXzZ');
  for (const way of arms) {
    const [z0, z1] = way > 0 ? [0, 3.5] : [-3.5, 0];
    b.box(-0.1, 0.1, 9.45, 9.6, z0, z1, PART.steel, POLE, 'xX');
    const head = way > 0 ? 2.38 : -3.42;
    b.poly([[-0.2, 9.45, head], [0.2, 9.45, head], [0.2, 9.45, head + 1.04], [-0.2, 9.45, head + 1.04]], PART.lamp, 0xffe0ae);
  }
  return b.build();
}

/**
 * Light on whatever ground was already drawn: the picture is multiplied up, so grass comes out
 * green, paint white and asphalt grey, as under a real lamp.
 */
function poolMaterial(real: readonly THREE.Vector3[]): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    uniforms: { uPools: lens.uPools, uHazeDensity: atmosphere.uHazeDensity, uReal: { value: real }, uWarm: { value: WARM } },
    vertexShader: /* glsl */ `
      varying vec2 vPool;
      varying float vFar;
      varying float vShare;
      varying vec4 vNearA;
      varying vec4 vNearB;
      attribute vec4 aNearA;
      attribute vec4 aNearB;
      /** The lamps that are real lights: x, z and how much of the light is real. */
      uniform vec3 uReal[${REAL}];
      void main() {
        vShare = 1.0;
        for (int i = 0; i < ${REAL}; i++) {
          if (distance(uReal[i].xy, instanceMatrix[3].xz) < 0.5) vShare = 1.0 - uReal[i].z;
        }
        vPool = position.xz * 2.0;
        vNearA = aNearA;
        vNearB = aNearB;
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vFar = distance(world.xyz, cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uPools;
      uniform float uHazeDensity;
      varying vec2 vPool;
      varying float vFar;
      varying float vShare;
      varying vec4 vNearA;
      varying vec4 vNearB;
      uniform vec3 uWarm;
      float claim(vec2 to) {
        float d = dot(to, to) + 0.004;
        // Nothing past the edge of its own pool.
        return (1.0 - smoothstep(0.5, 1.0, length(to))) / (d * d);
      }
      void main() {
        float r = length(vPool);
        // Light from a lamp above a floor, eased to nothing at the edge of the disc.
        float fall = pow(1.0 / (1.0 + r * r * ${(POOL * POOL / REACH ** 2).toFixed(2)}), 1.5) * (1.0 - smoothstep(0.6, 1.0, r));
        vec3 gain = 1.0 + uWarm * ${GAIN.toFixed(1)} * fall * vShare * uPools * exp(-vFar * uHazeDensity);
        // Pools multiply where they overlap, so each point is shared out among the lamps round it.
        float mine = claim(vPool);
        float share = mine / (mine + 1e-5 + claim(vPool - vNearA.xy) + claim(vPool - vNearA.zw) + claim(vPool - vNearB.xy) + claim(vPool - vNearB.zw));
        gl_FragColor = vec4(pow(gain, vec3(share)) - 1.0, 1.0);
      }`,
  });
}

/** For each lamp, where the four nearest whose pools meet its own are, in pool radii; far off when there are fewer. */
export function nearestLamps(lamps: readonly { readonly x: number; readonly z: number }[]): number[][] {
  const cell = POOL * 2;
  const cells = new Map<string, number[]>();
  const keyOf = (x: number, z: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  lamps.forEach(({ x, z }, k) => {
    const key = keyOf(x, z);
    cells.set(key, [...(cells.get(key) ?? []), k]);
  });
  return lamps.map(({ x, z }, k) => {
    const near: [number, number][] = [];
    for (const i of [-cell, 0, cell]) {
      for (const j of [-cell, 0, cell]) {
        for (const n of cells.get(keyOf(x + i, z + j)) ?? []) {
          const dx = (lamps[n]!.x - x) / POOL, dz = (lamps[n]!.z - z) / POOL;
          if (n !== k && Math.hypot(dx, dz) < 2) near.push([dx, dz]);
        }
      }
    }
    near.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    return Array.from({ length: 4 }, (_, n) => near[n] ?? [1000, 1000]).flat();
  });
}

export interface Lamps {
  /** Moves the real lights to the lamps nearest a point, and any falling ones. */
  update(x: number, z: number, dt: number): void;
  /** Puts away the fallen. */
  clear(): void;
}

/** Places the lamps. All but those on the highways' medians can be knocked down. */
export function plantLamps(t: Town, group: THREE.Group, instanced: Instanced, paint: THREE.Material,
  mouths: readonly (readonly [number, number])[], breakables: Breakables): Lamps {
  const real = Array.from({ length: REAL }, () => new THREE.Vector3(1e6, 1e6, 0));
  const lights = real.map(() => new THREE.PointLight(WARM, 0, 46, 2));
  group.add(...lights);
  const glasses: { readonly x: number; readonly z: number; out: boolean }[] = [];
  const plain = livery(0xffffff, 0xffffff, 0);
  const toppled: Fallen[] = [];
  let fromX = Infinity, fromZ = Infinity;
  const posts = (arms: readonly (1 | -1)[]) => {
    const near = instanced(lampPost(arms), paint, { reach: NEAR_POST, shadow: true, extras: LIVERY });
    const far = instanced(farLampPost(arms), paint, { from: NEAR_POST, reach: 900, extras: LIVERY });
    const fallen = createFallen(group, lampPost(arms, true), paint);
    toppled.push(fallen);
    return (x: number, z: number, yaw: number, where: 'street' | 'median' | 'lot' = 'street'): void => {
      const parts = [near, far].map((put) => [put, put(x, 0, z, 1, 1, 1, yaw, undefined, plain)] as const);
      // The two heads over a parking lot make one light between them.
      const heads = where === 'lot' ? [lit(x, z)] : arms.map((way) => lit(x + Math.sin(yaw) * 2.9 * way, z + Math.cos(yaw) * 2.9 * way));
      if (where === 'median') return;
      const dark = (out: boolean) => {
        for (const k of heads) {
          glasses[k]!.out = out;
          for (const put of [pools, sparks]) put.hide(k, out);
        }
        fromX = Infinity;
      };
      breakables.add({
        x, z, hw: 0.2, hd: 0.2, yaw, height: 0.7, colour: POLE, kind: 'metal', keep: 0.88, parts,
        broken(vx, vz) { fallen.fell(x, z, yaw, vx, vz); dark(true); },
        mended() { dark(false); },
      });
    };
  };
  const single = posts([1]);
  const twin = posts([1, -1]);
  const pools = instanced(new THREE.CircleGeometry(0.5, 28).rotateX(-Math.PI / 2), poolMaterial(real), { reach: 640, extras: { aNearA: 4, aNearB: 4 } });
  // Heads too far off to have a post drawn still show as points of light.
  const sparks = instanced(new THREE.BoxGeometry(), hazed(sparkMaterial()), { from: 420 });
  /** Puts the light under a lamp's head; its pool and its spark are numbered as it is. */
  const lit = (x: number, z: number): number => {
    sparks(x, GLASS, z, 0.5, 0.2, 0.5);
    return glasses.push({ x, z, out: false }) - 1;
  };
  for (const lamp of t.lamps) {
    const hit = nearestRoad(lamp.x, lamp.z, 4);
    const median = !!hit && t.roads[hit.road]!.cls === 'highway';
    // Main-road lamps already face the road; a median lamp's yaw is the highway's heading.
    const tx = Math.sin(lamp.yaw), tz = -Math.cos(lamp.yaw);
    const yaw = median ? Math.atan2(-tz, tx) : lamp.yaw;
    (median ? twin : single)(lamp.x, lamp.z, yaw, median ? 'median' : 'street');
  }
  // Along the neighbourhood streets, on the side away from the utility poles.
  const nearMouth = mouthFinder(mouths);
  for (const road of t.roads) {
    if (road.cls !== 'local') continue;
    const side = road.id % 2 ? -1 : 1;
    const out = PROFILES.local.kerb + 0.75;
    const end = road.path.length - t.nodes[road.to]!.radius - 8;
    for (let s = t.nodes[road.from]!.radius + 18; s < end; s += 40) {
      const p = [0, 5, -5, 10, -10, 15, -15].filter((shift) => s + shift > 0 && s + shift < end).map((shift) => sampleAt(road.path, s + shift)).map((q) => ({ x: q.x - q.tz * out * side, z: q.z + q.tx * out * side, q }))
        .find((c) => !nearMouth(c.x, c.z, 4));
      if (!p) continue;
      const rx = -p.q.tz * side, rz = p.q.tx * side;
      single(p.x, p.z, Math.atan2(-rx, -rz));
    }
  }
  // Twin lamps down the middle of each mall's lot and each landmark's.
  for (const pad of t.pads) {
    const c = Math.cos(pad.yaw), s = Math.sin(pad.yaw);
    const n = Math.max(1, Math.round(pad.hw / 22));
    for (let k = 0; k < n; k++) {
      const a = ((k + 0.5) / n * 2 - 1) * pad.hw;
      const x = pad.x + c * a, z = pad.z - s * a;
      twin(x, z, pad.yaw, 'lot');
    }
  }

  for (const [k, near] of nearestLamps(glasses).entries()) {
    const { x, z } = glasses[k]!;
    pools(x, 0.15, z, POOL * 2, 1, POOL * 2, 0, undefined, near);
  }

  // The lamps nearest the driver, looked for again only once it has moved a little.
  let near: { x: number; z: number; d: number }[] = [];
  const shine = (cx: number, cz: number): void => {
    const on = lens.uCity.value > 0.12;
    for (const light of lights) light.visible = on;
    if (!on) {
      for (const spot of real) spot.z = 0;
      return;
    }
    if (Math.abs(cx - fromX) + Math.abs(cz - fromZ) > 0.3) {
      fromX = cx;
      fromZ = cz;
      near = [];
      for (const { x, z, out } of glasses) {
        if (out) continue;
        const d = Math.hypot(x - cx, z - cz);
        if (d < 220) near.push({ x, z, d });
      }
      near.sort((a, b) => a.d - b.d);
    }
    const limit = near[REAL]?.d ?? 220;
    lights.forEach((light, k) => {
      const lamp = near[k];
      const share = lamp ? Math.min(1, Math.max(0, (limit - lamp.d) / HANDOVER)) : 0;
      light.intensity = CANDELA * share * smoothstep(0.12, 0.8, lens.uCity.value);
      if (!lamp) return;
      light.position.set(lamp.x, GLASS - 0.3, lamp.z);
      real[k]!.set(lamp.x, lamp.z, share);
    });
  };
  return {
    update(x, z, dt) {
      for (const fallen of toppled) fallen.update(dt);
      shine(x, z);
    },
    clear() { for (const fallen of toppled) fallen.clear(); },
  };
}

function sparkMaterial(): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNightCity = lens.uCity;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNightCity;')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb *= 3.0 * uNightCity;');
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uNightCity;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nif (uNightCity < 0.1) transformed = vec3(0.0);');
  };
  return material;
}
