/** Surfaces for the town: marked asphalt, concrete sidewalks, lawns and house walls. */
import * as THREE from 'three';
import type { Loader } from '../../core/assets';
import { bindAtmosphere, hazed } from '../../world/atmosphere';
import { lens } from '../../world/conditions/lens';
import { patchWetRoad } from '../../world/conditions/wet';

const LINES = /* glsl */ `
  float line(float d, float r) {
    float aa = max(0.002, 0.68 * fwidth(d));
    return 1.0 - smoothstep(r - aa, r + aa, d);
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
        float bay = line(abs(mod(along, 2.8) - 1.4) - 1.4 + 0.05, 0.05);
        white = bay * step(vInfo.y - 6.0, lat) * step(lat, vInfo.y - 0.8);
      }
      // Stop bar and zebra crossing on the approach side at signalled ends.
      float kerb = kind == 2 ? 14.6 : kind == 1 ? 8.2 : 5.2;
      if (kind >= 0 && kind <= 2) {
        float flags = vInfo.w;
        float endSide = step(0.5, mod(flags, 2.0)) * step(0.2, across) * step(across, kerb);
        float startSide = step(1.5, flags) * step(across, -0.2) * step(-kerb, across);
        float bar = endSide * line(abs(along - (vInfo.z - 5.5)), 0.25) + startSide * line(abs(along - (vInfo.y + 4.5)), 0.25);
        float zebraEnd = step(0.5, mod(flags, 2.0)) * step(vInfo.z - 4.6, along) * step(along, vInfo.z - 1.2);
        float zebraStart = step(1.5, flags) * step(vInfo.y, along) * step(along, vInfo.y + 3.4);
        float zebra = max(zebraEnd, zebraStart) * step(mod(across, 1.25), 0.6) * step(lat, kerb - 0.3);
        white = max(white, max(bar, zebra));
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
      diffuseColor.rgb *= mix(near, far, 0.45) * 1.35;`);
  };
  return grass;
}

/** Siding with windows on every face and a front door, lit from inside at night. */
export function houseMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.86 });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.uniforms.uNightCity = lens.uNight;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      attribute float aDoor;
      varying vec4 vHouse;
      varying float vFront;
      varying float vDoor;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      vDoor = aDoor;
      vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      float span = abs(normal.x) > 0.5 ? size.z : size.x;
      vHouse = vec4(uv.x * span, uv.y * size.y, span, size.y);
      vFront = normal.z;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vHouse;
      varying float vFront;
      varying float vDoor;
      uniform float uNightCity;`).replace('#include <color_fragment>', `#include <color_fragment>
      vec2 p = vHouse.xy;
      float column = mod(p.x - 0.5 * mod(vHouse.z, 3.4), 3.4);
      float storey = mod(p.y, 3.0);
      float edge = step(1.2, p.x) * step(p.x, vHouse.z - 1.2);
      // aDoor is the door's share of the front's width; negative for a house without a garage.
      float doorAt = abs(vDoor);
      vec2 door = vec2(p.x - vHouse.z * doorAt, p.y);
      float garageAt = doorAt < 0.5 ? 0.775 : 0.225;
      // No ground-floor window beside the front door, or behind the garage door.
      float byDoor = step(0.5, vFront) * step(p.y, 2.9) * max(step(abs(door.x), 1.5),
        step(0.0, vDoor) * step(abs(p.x - vHouse.z * garageAt), 2.2));
      float openings = edge * step(p.y, vHouse.w - 0.6) * (1. - byDoor);
      float pane = step(1.0, column) * step(column, 2.4) * step(0.9, storey) * step(storey, 2.2) * openings;
      // A painted frame round each window, a sill under it and glazing bars across it.
      float frame = step(0.88, column) * step(column, 2.52) * step(0.78, storey) * step(storey, 2.32) * openings;
      float sill = step(0.8, column) * step(column, 2.6) * step(0.7, storey) * step(storey, 0.84) * openings;
      float bars = pane * max(step(abs(column - 1.7), 0.035), step(abs(storey - 1.55), 0.035));
      float doorway = step(0.5, vFront) * step(abs(door.x), 0.55) * step(door.y, 2.15);
      float doorFrame = step(0.5, vFront) * step(abs(door.x), 0.68) * step(door.y, 2.28) * (1. - doorway);
      float panel = doorway * step(0.12, abs(door.x)) * step(abs(door.x), 0.44)
        * (step(0.25, door.y) * step(door.y, 0.95) + step(1.15, door.y) * step(door.y, 1.95));
      float siding = 0.94 + 0.06 * step(0.5, fract(p.y / 0.22));
      diffuseColor.rgb *= siding;
      vec3 trimColour = vec3(0.93, 0.92, 0.88);
      diffuseColor.rgb = mix(diffuseColor.rgb, trimColour, max(frame, max(sill, doorFrame)));
      vec3 doorColour = mix(vec3(0.42, 0.27, 0.17), vec3(0.16, 0.24, 0.3), step(0.5, fract(vHouse.z * 7.31)));
      diffuseColor.rgb = mix(diffuseColor.rgb, doorColour * (1. - 0.18 * panel), doorway);
      // Glass darkens toward the sill, catching the sky at the top.
      vec3 glass = mix(vec3(0.09, 0.12, 0.15), vec3(0.32, 0.38, 0.44), smoothstep(1.0, 2.2, storey) * 0.7);
      diffuseColor.rgb = mix(diffuseColor.rgb, glass, pane * (1. - doorway));
      diffuseColor.rgb = mix(diffuseColor.rgb, trimColour, bars * (1. - doorway));
      float lit = pane * (1. - bars) * step(0.45, fract(sin(dot(floor(vec2(p.x / 3.4, p.y / 3.) + vHouse.zw), vec2(12.9898, 78.233))) * 43758.5453));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * lit * 0.9 * smoothstep(0.05, 0.5, uNightCity);`);
  };
  return hazed(material);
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

/** A sectional garage door: four raised panels across, with a dark gap at each joint. */
export function garageMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.7 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      varying vec2 vDoorUv;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      vDoorUv = uv;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vDoorUv;`).replace('#include <color_fragment>', `#include <color_fragment>
      float rows = fract(vDoorUv.y * 4.0);
      float joint = 1.0 - smoothstep(0.0, 0.05, rows) * smoothstep(1.0, 0.95, rows);
      float column = fract(vDoorUv.x * 4.0);
      float inset = step(0.12, rows) * step(rows, 0.88) * step(0.08, column) * step(column, 0.92);
      diffuseColor.rgb *= (1.0 - 0.45 * joint) * (1.0 - 0.07 * inset);`);
  };
  return hazed(material);
}
