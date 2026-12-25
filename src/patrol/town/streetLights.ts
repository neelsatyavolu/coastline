/** Street lamps, and the pools of light they throw on the ground after dark. */
import * as THREE from 'three';
import { smoothstep } from '../../core/math';
import { atmosphere, hazed } from '../../world/atmosphere';
import { lens } from '../../world/conditions/lens';
import { nearestRoad } from './ground';
import type { Town } from './layout';
import { Builder, livery, LIVERY, PART } from './parts';
import type { Instanced } from './rings';

const POLE = 0x4a5256;
/** Height of a lamp's glass above the ground. */
const GLASS = 9.4;
/** The nearest lamps to the camera are real lights, so cars and houses under them are lit too. */
const REAL = 6;
/** Metres over which a real light hands over to its painted pool as another lamp comes nearer. */
const HANDOVER = 18;
const CANDELA = 420;
/** How much brighter than moonlight the ground is under a lamp. */
const GAIN = 48;
const WARM = new THREE.Color(1, 0.74, 0.44);

/** A tapered post with a curved arm over the road (+Z) and a flat lamp head. */
function lampPost(arms: readonly (1 | -1)[]): THREE.BufferGeometry {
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
    b.poly([[-0.2, 9.45, z0 + 0.08], [0.2, 9.45, z0 + 0.08], [0.2, 9.45, z1 - 0.08], [-0.2, 9.45, z1 - 0.08]], PART.lamp, 0xffe0ae);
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
    uniforms: { uNightCity: lens.uNight, uHazeDensity: atmosphere.uHazeDensity, uReal: { value: real }, uWarm: { value: WARM } },
    vertexShader: /* glsl */ `
      varying vec2 vPool;
      varying float vFar;
      varying float vShare;
      /** The lamps that are real lights: x, z and how much of the light is real. */
      uniform vec3 uReal[${REAL}];
      void main() {
        vShare = 1.0;
        for (int i = 0; i < ${REAL}; i++) {
          if (distance(uReal[i].xy, instanceMatrix[3].xz) < 0.5) vShare = 1.0 - uReal[i].z;
        }
        vPool = position.xz * 2.0;
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vFar = distance(world.xyz, cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uNightCity;
      uniform float uHazeDensity;
      varying vec2 vPool;
      varying float vFar;
      varying float vShare;
      uniform vec3 uWarm;
      void main() {
        float r = length(vPool);
        // Light from a lamp above a floor, eased to nothing at the edge of the disc.
        float fall = pow(1.0 / (1.0 + r * r * 4.0), 1.5) * (1.0 - smoothstep(0.5, 1.0, r));
        gl_FragColor = vec4(uWarm * ${GAIN.toFixed(1)} * fall * vShare * smoothstep(0.12, 0.8, uNightCity) * exp(-vFar * uHazeDensity), 1.0);
      }`,
  });
}

/** Places the lamps; returns the function that moves the real lights to those nearest a point. */
export function plantLamps(t: Town, group: THREE.Group, instanced: Instanced, paint: THREE.Material): (x: number, z: number) => void {
  const real = Array.from({ length: REAL }, () => new THREE.Vector3(1e6, 1e6, 0));
  const lights = real.map(() => new THREE.PointLight(WARM, 0, 46, 2));
  group.add(...lights);
  const glasses: { readonly x: number; readonly z: number }[] = [];
  const single = instanced(lampPost([1]), paint, { reach: 900, shadow: true, extras: LIVERY });
  const twin = instanced(lampPost([1, -1]), paint, { reach: 900, shadow: true, extras: LIVERY });
  const pools = instanced(new THREE.CircleGeometry(0.5, 28).rotateX(-Math.PI / 2), poolMaterial(real), { reach: 640 });
  // Heads too far off to have a post drawn still show as points of light.
  const sparks = instanced(new THREE.BoxGeometry(), hazed(sparkMaterial()), { from: 420 });
  const plain = livery(0xffffff, 0xffffff, 0);
  for (const lamp of t.lamps) {
    const hit = nearestRoad(lamp.x, lamp.z, 4);
    const median = !!hit && t.roads[hit.road]!.cls === 'highway';
    // Main-road lamps already face the road; a median lamp's yaw is the highway's heading.
    const tx = Math.sin(lamp.yaw), tz = -Math.cos(lamp.yaw);
    const yaw = median ? Math.atan2(-tz, tx) : lamp.yaw;
    (median ? twin : single)(lamp.x, 0, lamp.z, 1, 1, 1, yaw, undefined, plain);
    for (const way of median ? [1, -1] : [1]) {
      const x = lamp.x + Math.sin(yaw) * 2.9 * way, z = lamp.z + Math.cos(yaw) * 2.9 * way;
      pools(x, 0.15, z, 36, 1, 36);
      sparks(x, GLASS, z, 0.5, 0.2, 0.5);
      glasses.push({ x, z });
    }
  }

  return (cx, cz) => {
    const on = lens.uNight.value > 0.12;
    for (const light of lights) light.visible = on;
    if (!on) {
      for (const spot of real) spot.z = 0;
      return;
    }
    const near = glasses.map((g) => ({ ...g, d: Math.hypot(g.x - cx, g.z - cz) })).filter((g) => g.d < 220)
      .sort((a, b) => a.d - b.d);
    const limit = near[REAL]?.d ?? 220;
    lights.forEach((light, k) => {
      const lamp = near[k];
      const share = lamp ? Math.min(1, Math.max(0, (limit - lamp.d) / HANDOVER)) : 0;
      light.intensity = CANDELA * share * smoothstep(0.12, 0.8, lens.uNight.value);
      if (!lamp) return;
      light.position.set(lamp.x, GLASS - 0.3, lamp.z);
      real[k]!.set(lamp.x, lamp.z, share);
    });
  };
}

function sparkMaterial(): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNightCity = lens.uNight;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNightCity;')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb *= 3.0 * uNightCity;');
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uNightCity;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nif (uNightCity < 0.1) transformed = vec3(0.0);');
  };
  return material;
}
