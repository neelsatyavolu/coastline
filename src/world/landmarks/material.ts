/**
 * One material for everything built by the kit. Surface kind, gloss and glow
 * travel in vertex attributes; grain comes from a stack of photographs.
 */
import * as THREE from 'three';
import type { Loader } from '../../core/assets';
import { bindAtmosphere } from '../atmosphere';
import { LAYER_COUNT } from './surfaces';

export interface Surfaces {
  readonly colour: THREE.DataArrayTexture;
  readonly normal: THREE.DataArrayTexture;
}

/** Cuts a vertical strip of square tiles into a texture array. */
async function arrayTexture(loader: Loader, file: string): Promise<THREE.DataArrayTexture> {
  // Unflipped, so that the first tile in the file is the first layer.
  const source = await loader.texture(file, { repeat: false, flip: false });
  const image = source.image as ImageBitmap | HTMLImageElement;
  const size = image.width;
  if (image.height !== size * LAYER_COUNT) {
    throw new Error(`${file} should hold ${LAYER_COUNT} square layers. Re-run scripts/assets/landmarks.mjs.`);
  }
  const canvas = new OffscreenCanvas(size, image.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error(`Couldn't unpack ${file}: no 2D canvas.`);
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, size, image.height);
  source.dispose();
  if ('close' in image) image.close();
  const texture = new THREE.DataArrayTexture(new Uint8Array(data.buffer), size, size, LAYER_COUNT);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const stacks = new WeakMap<Loader, Promise<Surfaces>>();

/** The texture stacks, unpacked once however many features ask. */
export function loadSurfaces(loader: Loader): Promise<Surfaces> {
  let found = stacks.get(loader);
  if (!found) {
    found = Promise.all([
      arrayTexture(loader, 'landmarks/surfaces.webp'),
      arrayTexture(loader, 'landmarks/surfaces-nor.webp'),
    ]).then(([colour, normal]) => ({ colour, normal }));
    stacks.set(loader, found);
  }
  return found;
}

const ANIMAL_VARYINGS = /* glsl */ `
varying vec3 vBody;
varying float vPale;
varying float vHeight;
varying float vBreed;`;

const ANIMAL_PARS = /* glsl */ `${ANIMAL_VARYINGS}
float curl(vec3 p) {
  return sin(p.x + sin(p.z * 1.3)) * sin(p.y * 1.2 + sin(p.x * 0.7)) * sin(p.z + sin(p.y * 1.5));
}`;

/** Mottled hides, grubby clumped fleece, and shade under the belly and between the legs. */
const ANIMAL_COAT = /* glsl */ `
float patches = curl(vBody * 4.3) + 0.5 * curl(vBody * 9.7);
float fleece = curl(vBody * 38.0) + 0.5 * curl(vBody * 71.0);
diffuseColor.rgb *= 1.0 + patches * mix(0.3, 0.14, vPale) + fleece * 0.16 * vPale;
diffuseColor.rgb *= 1.0 - 0.14 * vPale;
// Black, red and dun beasts share a field.
vec3 breed = vBreed < -0.3 ? vec3(0.1, 0.22, 0.42) : vBreed > 0.5 ? vec3(2.3, 5.0, 6.5) : vec3(1.0);
diffuseColor.rgb *= mix(breed, vec3(1.0), vPale);
diffuseColor.rgb *= mix(vec3(1.0), vec3(0.82, 0.72, 0.56), vPale * smoothstep(0.1, 0.8, curl(vBody * 2.6)));
diffuseColor.rgb *= mix(0.42, 1.0, smoothstep(0.1, 1.25, vHeight));`;

/** Locks of wool and the lie of a hide catch the low sun unevenly. */
const ANIMAL_RELIEF = /* glsl */ `
vec3 lumps = vec3(curl(vBody * 34.0), curl(vBody * 34.0 + 2.1), curl(vBody * 34.0 + 4.2));
normal = normalize(normal + mat3(viewMatrix) * lumps * mix(0.14, 0.42, vPale));`;

export interface LandmarkMaterialOptions {
  /** Animals dip their heads and shift their weight. */
  readonly graze?: { value: number };
  /** `grazeShift` of the point instance matrices are relative to, if it moves. */
  readonly grazeShift?: { value: number };
  /** Seconds; flags and washing flap where `sway` is set. */
  readonly wind?: { value: number };
}

/** Takes a moving anchor back out of each animal's phase, which follows its z. */
export const grazeShift = (anchor: number): number => (anchor * 0.9) % (Math.PI * 2);

/**
 * Meshes using this material must be instanced and carry a per-instance `lit`
 * attribute: how much direct sun reaches them.
 */
export function landmarkMaterial(surfaces: Surfaces, options: LandmarkMaterialOptions = {}): THREE.Material {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 0.85 });
  const graze = options.graze;
  const wind = options.wind;
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, { uSurface: { value: surfaces.colour }, uSurfaceNormal: { value: surfaces.normal } });
    if (graze) {
      shader.uniforms.uGrazeTime = graze;
      shader.uniforms.uGrazeShift = options.grazeShift ?? { value: 0 };
    }
    if (wind) shader.uniforms.uWind = wind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <color_vertex>', `#include <color_vertex>
        float slot = floor((surf.x + 0.5) / 16.0);
        if (slot > 0.5) vColor.rgb = slot < 1.5 ? tint1 : slot < 2.5 ? tint2 : tint3;`)
      .replace('#include <common>', `#include <common>
        attribute vec4 surf;
        attribute float lit;
        attribute float sway;
        attribute vec3 tint1;
        attribute vec3 tint2;
        attribute vec3 tint3;
        ${wind ? 'uniform float uWind;' : ''}
        ${graze ? `uniform float uGrazeTime;
        uniform float uGrazeShift;
        ${ANIMAL_VARYINGS}` : ''}
        varying vec4 vSurf;
        varying vec2 vTile;
        varying float vSun;
        varying float vRise;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${graze ? `
        // Head and neck swing about the shoulders; each animal keeps its own time.
        float own = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 0.9 - uGrazeShift;
        float lift = smoothstep(0.35, 0.8, sin(uGrazeTime * 0.23 + own) * 0.5 + 0.5);
        float chew = sin(uGrazeTime * 5.0 + own * 3.0) * 0.03 * (1.0 - lift);
        float angle = -sway * (lift * 1.25 + chew);
        vec2 pivot = vec2(1.0, 0.5);
        vec2 arm = vec2(transformed.y, transformed.z) - pivot;
        float c = cos(angle), s = sin(angle);
        transformed.y = pivot.x + arm.x * c + arm.y * s;
        transformed.z = pivot.y - arm.x * s + arm.y * c;` : ''}
        ${wind ? `
        float reach = position.x + position.z;
        float gust = sin(uWind * 4.3 - reach * 3.1 - position.y * 1.7) + 0.5 * sin(uWind * 7.1 - reach * 6.0);
        // Both faces of a sheet move the same way, whichever way each one looks.
        transformed.xz += abs(normal.xz) * sway * (gust * 0.13 + 0.05);
        transformed.y += sway * sin(uWind * 3.0 - reach * 2.0) * 0.04;` : ''}
        vSurf = surf;
        vTile = uv;
        vSun = lit;
        ${graze ? 'vBody = position + vec3(fract(own * 0.37) * 7.0);\n        vPale = step(0.25, color.g);\n        vHeight = position.y;\n        vBreed = color.r > color.b * 4.0 ? sin(own * 3.0 + 1.3) : 0.0;' : ''}
        vRise = transformed.y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray;
        uniform sampler2DArray uSurface;
        uniform sampler2DArray uSurfaceNormal;
        varying vec4 vSurf;
        varying vec2 vTile;
        varying float vSun;
        varying float vRise;
        ${graze ? ANIMAL_PARS : ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float layer = mod(floor(vSurf.x + 0.5), 16.0);
        vec3 grain = texture(uSurface, vec3(vTile, layer)).rgb * 2.0;
        if (layer > 0.5) diffuseColor.rgb *= grain;
        // Gravel gets drifts of paler and darker stone, and pebbles between the grain.
        if (layer > 7.5) {
          float drift = texture(uSurface, vec3(vTile * 0.13, 8.0)).g * 2.0;
          float pebble = texture(uSurface, vec3(vTile.yx * 3.7 + 0.31, 8.0)).g * 2.0;
          diffuseColor.rgb *= 1.28 * mix(1.0, drift, 0.5) * mix(1.0, pebble, 0.5);
        }
        // Splash-back and shade ground everything where it meets the earth.
        ${graze ? ANIMAL_COAT : 'diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(-0.1, 0.9, vRise));'}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.y * (layer > 0.5 ? 1.18 - 0.18 * grain.g : 1.0), 0.05, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.z;')
      .replace('#include <normal_fragment_maps>', `
        if (layer > 0.5) {
          vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
          vec2 st0 = dFdx(vTile), st1 = dFdy(vTile);
          vec3 q1p = cross(q1, normal), q0p = cross(normal, q0);
          vec3 T = q1p * st0.x + q0p * st1.x;
          vec3 B = q1p * st0.y + q0p * st1.y;
          float det = max(dot(T, T), dot(B, B));
          float scale = det == 0.0 ? 0.0 : inversesqrt(det);
          vec3 bump = texture(uSurfaceNormal, vec3(vTile, layer)).xyz * 2.0 - 1.0;
          bump.xy *= 0.7;
          normal = normalize(T * bump.x * scale + B * bump.y * scale + normal * bump.z);
        }
        ${graze ? ANIMAL_RELIEF : ''}`)
      .replace('#include <emissivemap_fragment>', `
        float room = 1.0;
        // Lit rooms vary behind the glass instead of reading as flat cards.
        if (vSurf.w > 0.8 && vSurf.w < 2.0) {
          room = 0.35 + 1.25 * pow(texture(uSurface, vec3(vTile * vec2(0.31, 0.19) + vRise * 0.01, 4.0)).g, 2.0)
            * (0.55 + 0.45 * sin(vTile.x * 7.0 + sin(vTile.y * 3.0)));
        }
        totalEmissiveRadiance += diffuseColor.rgb * vSurf.w * room;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= vSun;
        reflectedLight.directSpecular *= vSun;`);
  };
  material.customProgramCacheKey = () => `landmark-${graze ? 'graze' : wind ? 'wind' : 'still'}`;
  return material;
}

/** One copy's colours (sRGB hex) for the finishes in slots 1, 2 and 3. */
export type Tint = readonly [number, number, number];

/** One instance of a kit-built model, with its own amount of sunlight. */
export function litInstances(
  model: THREE.BufferGeometry, material: THREE.Material, lit: readonly number[], tints?: readonly Tint[],
): THREE.InstancedMesh {
  const geometry = new THREE.BufferGeometry();
  geometry.index = model.index;
  Object.assign(geometry.attributes, model.attributes);
  geometry.setAttribute('lit', new THREE.InstancedBufferAttribute(new Float32Array(lit), 1));
  geometry.boundingSphere = model.boundingSphere;
  if (tints) {
    for (const slot of [0, 1, 2] as const) {
      const data = new Float32Array(tints.flatMap((tint) => new THREE.Color(tint[slot]).toArray()));
      geometry.setAttribute(`tint${slot + 1}`, new THREE.InstancedBufferAttribute(data, 3));
    }
  }
  const mesh = new THREE.InstancedMesh(geometry, material, lit.length);
  mesh.receiveShadow = true;
  return mesh;
}

/** Frees a mesh made by `litInstances` without touching the shared model. */
export function disposeInstances(mesh: THREE.InstancedMesh): void {
  const own = mesh.geometry;
  for (const name of Object.keys(own.attributes)) {
    if (name !== 'lit' && !name.startsWith('tint')) own.deleteAttribute(name);
  }
  own.index = null;
  own.dispose();
  mesh.dispose();
}
