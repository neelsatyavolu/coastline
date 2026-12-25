/** Surfaces for the town: marked asphalt, concrete sidewalks, lawns and house walls. */
import * as THREE from 'three';
import type { Loader } from '../../core/assets';
import { bindAtmosphere, hazed } from '../../world/atmosphere';
import { patchWetRoad } from '../../world/conditions/wet';

const LINES = /* glsl */ `
  float line(float d, float r) {
    float aa = max(0.002, 0.68 * fwidth(d));
    return 1.0 - smoothstep(r - aa, r + aa, d);
  }
  float roadHash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  /** A lane arrow pointing up +y, its foot at the origin; turned aims it left. */
  float laneArrow(vec2 p, float turned) {
    if (turned < 0.5) {
      float stem = line(max(abs(p.x) - 0.09, abs(p.y - 1.1) - 1.1), 0.0);
      float head = line(max(abs(p.x) - (3.4 - p.y) * 0.32, 2.2 - p.y), 0.0);
      return max(stem, head);
    }
    float stem = line(max(abs(p.x - 0.1) - 0.09, abs(p.y - 1.0) - 1.0), 0.0);
    float bend = line(max(abs(p.x + 0.12) - 0.31, abs(p.y - 2.0) - 0.12), 0.0);
    float head = line(max(abs(p.y - 2.0) - (p.x + 1.15) * 0.62, p.x + 0.4), 0.0);
    return max(stem, max(bend, head));
  }`;

/**
 * Asphalt with paint. Each vertex carries `aRoad` (distance along, offset across) and
 * `aInfo` (class, start of the markings, end of the markings, stop lines): class 2 is
 * highway, 1 a main road, 0 a street, 3 a parking lot and -1 a bare junction.
 */
export async function roadMaterial(loader: Loader): Promise<THREE.MeshStandardMaterial> {
  const [map, normalMap, roughnessMap] = await Promise.all([
    loader.texture('tex/asphalt_diff.webp', { colour: true }), loader.texture('tex/asphalt_nor.webp'),
    loader.texture('tex/asphalt_rough.webp'),
  ]);
  const road = new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap,
    roughness: 0.94, normalScale: new THREE.Vector2(0.65, 0.65), envMapIntensity: 0.72 });
  road.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      attribute vec2 aRoad;
      attribute vec4 aInfo;
      varying vec2 vRoad;
      varying vec4 vInfo;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      vRoad = aRoad;
      vInfo = aInfo;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vRoad;
      varying vec4 vInfo;
      ${LINES}`).replace('#include <map_fragment>', `
      vec3 grain = texture(map, vMapUv).rgb;
      vec3 coarse = texture(map, vMapUv * 0.13).rgb;
      vec3 base = grain * (0.7 + 1.1 * coarse.g);
      float wear = coarse.b; // read by the wet-road patch
      float along = vRoad.x, across = vRoad.y, lat = abs(across);
      int kind = int(floor(vInfo.x + 0.5));
      float open = step(vInfo.y + 1.0, along) * step(along, vInfo.z - 6.0);
      float dash = step(mod(along, 12.0), 3.5);
      float white = 0.0, gold = 0.0;
      if (kind == 2) {
        gold = line(abs(lat - 0.75), 0.08) * open;
        white = max(line(abs(lat - 3.65), 0.08), line(abs(lat - 7.15), 0.08)) * dash * open;
        white = max(white, line(abs(lat - 10.75), 0.1) * open);
      } else if (kind == 1) {
        gold = line(abs(lat - 0.16), 0.06) * open;
        white = max(line(abs(lat - 3.65), 0.07) * dash, line(abs(lat - 7.2), 0.08)) * open;
      } else if (kind == 0) {
        gold = line(lat, 0.06) * step(mod(along, 9.0), 3.0) * open;
      } else if (kind == 3) {
        float bay = line(1.4 - abs(mod(along, 2.8) - 1.4), 0.06);
        // Far off, the lines blur to the little white they really hold.
        bay = mix(bay, 0.043, smoothstep(0.08, 0.5, fwidth(along)));
        white = bay * step(vInfo.y - 6.0, lat) * step(lat, vInfo.y - 0.8);
        // No bays across the ways in.
        white *= 1.0 - step(0.0, across) * step(min(abs(along - vInfo.z), abs(along - vInfo.w)), 4.1);
      }
      // Stop bar and zebra crossing on the approach side at signalled ends.
      float kerb = kind == 2 ? 14.6 : kind == 1 ? 8.2 : 5.2;
      if (kind >= 0 && kind <= 2) {
        float flags = vInfo.w;
        float endSide = step(0.5, mod(flags, 2.0)) * step(0.2, across) * step(across, kerb);
        float startSide = step(1.5, flags) * step(across, -0.2) * step(-kerb, across);
        float bar = endSide * line(abs(along - (vInfo.z - 5.5)), 0.25) + startSide * line(abs(along - (vInfo.y + 5.5)), 0.25);
        float zebraEnd = step(0.5, mod(flags, 2.0)) * step(vInfo.z - 4.6, along) * step(along, vInfo.z - 1.2);
        float zebraStart = step(1.5, flags) * step(vInfo.y + 1.2, along) * step(along, vInfo.y + 4.6);
        float zebra = max(zebraEnd, zebraStart) * step(mod(across, 1.25), 0.6) * step(lat, kerb - 0.3);
        white = max(white, max(bar, zebra));
      }
      // Turn arrows in the lanes on the way to a signal.
      if (kind == 1) {
        for (int side = 0; side < 2; side++) {
          float has = side == 0 ? step(0.5, mod(vInfo.w, 2.0)) * step(0.0, across) : step(1.5, vInfo.w) * step(across, 0.0);
          float gap = side == 0 ? vInfo.z - 5.5 - along : along - vInfo.y - 5.5;
          float way = side == 0 ? 1.0 : -1.0;
          for (int k = 0; k < 2; k++) {
            float y = gap - 9.0 - float(k) * 17.0;
            white = max(white, has * laneArrow(vec2(across * way - 1.9, 3.4 - y), 1.0));
            white = max(white, has * laneArrow(vec2(across * way - 5.4, 3.4 - y), 0.0));
          }
        }
      }
      // Years of use: oil down the middle of each lane, polished wheel tracks, patches and covers.
      if (kind >= 0 && kind <= 2) {
        float lane = kind == 0 ? abs(lat - 2.5) : abs(mod(lat - 0.15, 3.5) - 1.75);
        float used = kind == 2 ? step(0.8, lat) * step(lat, 10.7) : step(lat, kind == 1 ? 7.1 : 4.4);
        base *= 1.0 - used * 0.2 * (1.0 - smoothstep(0.1, 0.75, lane)) * (0.55 + 0.9 * coarse.r);
        base *= 1.0 + used * 0.09 * (1.0 - smoothstep(0.0, 0.32, abs(lane - 0.85)));
        vec2 cell = vec2(floor(along / 13.0), floor((across + 30.0) / 3.5));
        float roll = roadHash(cell);
        vec2 at = vec2(mod(along, 13.0) - 3.0 - 6.0 * roadHash(cell + 7.0), mod(across + 30.0, 3.5) - 1.75);
        if (kind != 2 && roll < 0.16) {
          vec2 size = vec2(1.0 + 2.4 * roadHash(cell + 3.0), 0.6 + 0.7 * roadHash(cell + 5.0));
          float inside = max(abs(at.x) - size.x, abs(at.y) - size.y);
          base *= 1.0 - 0.3 * line(inside, 0.0);
          base *= 1.0 - 0.35 * line(abs(inside), 0.03);
        } else if (kind != 2 && roll > 0.93) {
          float r = length(at);
          float ribs = 0.8 + 0.2 * step(0.5, fract(at.x * 9.0));
          base = mix(base, vec3(0.045, 0.043, 0.04) * ribs, line(r, 0.36));
          base *= 1.0 - 0.45 * line(abs(r - 0.4), 0.035);
        }
        // Grit and leaves gather along the kerb.
        if (kind != 2) base = mix(base, vec3(0.1, 0.085, 0.06), 0.4 * smoothstep(kerb - 0.8, kerb, lat) * coarse.g * 2.0);
      } else if (kind == 3) {
        vec2 bay = vec2(mod(along, 2.8) - 1.4, vInfo.y - 3.2 - lat);
        float drip = roadHash(vec2(floor(along / 2.8), sign(across)));
        base *= 1.0 - 0.4 * drip * (1.0 - smoothstep(0.1, 0.9, length(bay * vec2(1.0, 0.6))));
      }
      vec3 ink = gold > white ? vec3(0.85, 0.55, 0.06) : vec3(0.8, 0.8, 0.74);
      float paint = max(white, gold) * smoothstep(0.02, 0.16, grain.g + 0.16 * coarse.r);
      diffuseColor.rgb = mix(base, ink, paint * 0.92);`);
  };
  patchWetRoad(road);
  return road;
}

/** Concrete slabs in world space, for sidewalks, driveways and turning circles. */
export function walkMaterial(stone: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xb4b0a5, roughness: 0.93 });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.uniforms.uStone = { value: stone };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSlab;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vSlab = (modelMatrix * instanceMatrix * vec4(position, 1.)).xz;
        #else
          vSlab = (modelMatrix * vec4(position, 1.)).xz;
        #endif`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vSlab;
      uniform sampler2D uStone;`).replace('#include <map_fragment>', `
      vec2 seam = abs(mod(vSlab, 1.6) - 0.8);
      float joint = smoothstep(0.76, 0.79, max(seam.x, seam.y));
      vec3 stone = texture(uStone, vSlab / 5.).rgb;
      diffuseColor.rgb *= (0.78 + 0.5 * stone.g) * (1. - 0.28 * joint);`);
  };
  return hazed(material);
}

export async function grassMaterial(loader: Loader): Promise<THREE.MeshStandardMaterial> {
  const [map, normalMap] = await Promise.all([
    loader.texture('tex/grass_diff.webp', { colour: true }), loader.texture('tex/grass_nor.webp'),
  ]);
  const grass = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.97, color: 0xa3b08a });
  grass.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vLawn;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLawn = (modelMatrix * vec4(position, 1.)).xz;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vLawn;`).replace('#include <map_fragment>', `
      vec3 near = texture(map, vLawn / 4.).rgb;
      vec3 far = texture(map, vLawn / 37.).rgb;
      // Open ground: greener in the hollows, cured to straw on the rises, with paths of bare soil.
      float dry = airNoise(vLawn / 61.) * 0.6 + airNoise(vLawn / 17.) * 0.4;
      float bare = smoothstep(0.7, 0.86, airNoise(vLawn / 9. + 40.) * 0.5 + dry * 0.55);
      vec3 meadow = mix(vec3(0.8, 1.12, 0.58), vec3(1.3, 1.26, 0.64), smoothstep(0.38, 0.8, dry));
      diffuseColor.rgb *= mix(near, far, 0.45) * 1.5 * mix(meadow, vec3(1.25, 0.98, 0.76), bare * 0.6);`);
  };
  return grass;
}

/** Mown grass for one lot, striped by the mower along the plot. The instance colour is the lawn's own green. */
export function lawnMaterial(map: THREE.Texture, normalMap: THREE.Texture): THREE.MeshStandardMaterial {
  const grass = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.95,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  grass.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec4 vPlot;\nvarying float vEdge;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec2 plot = position.xz * vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz));
        vPlot = vec4((modelMatrix * instanceMatrix * vec4(position, 1.)).xz, plot.x, plot.y + 0.5 * length(instanceMatrix[2].xyz));
        vEdge = 0.5 * length(instanceMatrix[0].xyz);`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vPlot;\nvarying float vEdge;')
      .replace('#include <map_fragment>', `
        // Ragged where it runs out into the open ground, at the sides and the back; the sidewalk keeps a clean edge.
        float tuft = airNoise(vPlot.xy * 0.9) * 0.9 + airNoise(vPlot.xy * 5.0) * 0.5;
        if (min(vEdge - abs(vPlot.z), vPlot.w) < tuft) discard;
        vec3 blades = texture(map, vPlot.xy / 2.6).rgb;
        vec3 broad = texture(map, vPlot.xy / 23.).rgb;
        float stripe = vPlot.z / 1.1;
        float mown = (smoothstep(-0.15, 0.15, sin(stripe * 3.14159)) - 0.5) * (1.0 - smoothstep(0.3, 1.2, fwidth(stripe)));
        diffuseColor.rgb *= mix(blades, broad, 0.4) * 2.7 * (1.0 + 0.13 * mown);`);
  };
  return hazed(grass);
}

/** Wooden boards for the back-yard fences, worked out along each instanced box's long side. */
export function fenceMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      varying vec2 vBoard;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vBoard = vec2(size.x > size.z ? position.x * size.x : position.z * size.z, position.y * size.y);`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vBoard;`).replace('#include <color_fragment>', `#include <color_fragment>
      float u = vBoard.x / 0.24;
      float board = fract(u);
      float aa = max(0.06, fwidth(u));
      // Seams fade out with distance instead of shimmering.
      float seam = (1.0 - smoothstep(0.0, aa, board) * smoothstep(1.0, 1.0 - aa, board)) * (1.0 - smoothstep(0.15, 0.5, fwidth(u)));
      float grain = 0.92 + 0.08 * fract(sin(floor(u) * 91.7) * 43758.5);
      float gap = 1.0 - seam;
      float rail = step(abs(vBoard.y - 0.35), 0.06) + step(abs(vBoard.y - 1.25), 0.06);
      diffuseColor.rgb *= grain * mix(0.45, 1.0, gap) * (1.0 - 0.18 * min(rail, 1.0));`);
  };
  return hazed(material);
}
