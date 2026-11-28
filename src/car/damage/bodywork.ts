/**
 * Dents, crumpled reflections and scratches, added to the body's own materials.
 * Everything is worked out from where a point sits on the car, so neighbouring
 * panels move together and no seams open.
 */
import * as THREE from 'three';
import type { CarModel } from '../carModel';
import { ruleFor } from '../carMaterials';
import { bodyAhead, type CarEntry } from '../catalog/types';
import type { Damage } from './state';

const PARS = /* glsl */ `
uniform vec4 uDamage;     // front, rear, left, right
uniform vec3 uDamageBox;  // half width, half length, middle of the body along z
varying vec3 vDamagePos;
float damageHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float damageNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(damageHash(i), damageHash(i + vec3(1, 0, 0)), f.x), mix(damageHash(i + vec3(0, 1, 0)), damageHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(damageHash(i + vec3(0, 0, 1)), damageHash(i + vec3(1, 0, 1)), f.x), mix(damageHash(i + vec3(0, 1, 1)), damageHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
// How far into each damaged side a point of the body lies. The nose is towards -z.
vec4 damageZones(vec3 p) {
  float along = p.z - uDamageBox.z;
  return uDamage * vec4(
    smoothstep(uDamageBox.y - 1.2, uDamageBox.y - 0.15, -along),
    smoothstep(uDamageBox.y - 1.2, uDamageBox.y - 0.15, along),
    smoothstep(uDamageBox.x - 0.45, uDamageBox.x - 0.08, -p.x),
    smoothstep(uDamageBox.x - 0.45, uDamageBox.x - 0.08, p.x));
}`;

const DENT = /* glsl */ `#include <begin_vertex>
vDamagePos = vec3(0.0);
if (dot(uDamage, vec4(1.0)) > 0.0) {
  mat4 toCar = uDamageFrame * modelMatrix;
  vDamagePos = (toCar * vec4(transformed, 1.0)).xyz;
  vec4 hit = damageZones(vDamagePos);
  float fold = 0.3 + 1.0 * damageNoise(vDamagePos * 4.0) + 0.4 * damageNoise(vDamagePos * 11.0);
  vec3 push = vec3(hit.z - hit.w, -0.4 * max(hit.x, hit.y), hit.x - hit.y) * fold * 0.09;
  transformed += inverse(mat3(toCar)) * push;
}`;

const MARKS = /* glsl */ `#include <color_fragment>
float damageHurt = 0.0;
float damageScratch = 0.0;
if (dot(uDamage, vec4(1.0)) > 0.0) {
  vec4 hit = damageZones(vDamagePos);
  damageHurt = clamp(max(max(hit.x, hit.y), max(hit.z, hit.w)) * 1.7, 0.0, 1.0);
  // Long thin marks along the car, and bare patches where it was hit hardest.
  float streak = damageNoise(vDamagePos * vec3(5.0, 95.0, 3.0)) * 0.75 + damageNoise(vDamagePos * vec3(14.0, 190.0, 9.0)) * 0.25;
  float patches = damageNoise(vDamagePos * 9.0) * 0.65 + damageNoise(vDamagePos * 34.0) * 0.35;
  damageScratch = damageHurt * max(
    0.8 * smoothstep(0.78 - 0.1 * damageHurt, 0.82 - 0.1 * damageHurt, streak),
    smoothstep(0.86 - 0.12 * damageHurt, 0.89 - 0.12 * damageHurt, patches));
  // Road grime ground into the folds.
  diffuseColor.rgb *= 1.0 - 0.45 * damageHurt * smoothstep(0.3, 0.85, damageNoise(vDamagePos * 3.5));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.215, 0.2), damageScratch);
}`;

const CRUMPLE = /* glsl */ `#include <clearcoat_normal_fragment_maps>
if (damageHurt > 0.0) {
  vec3 bent = vec3(damageNoise(vDamagePos * 8.0 + 1.3), damageNoise(vDamagePos * 8.0 + 7.7), damageNoise(vDamagePos * 8.0 + 4.1)) - 0.5;
  normal = normalize(normal + bent * damageHurt * 0.8);
  #ifdef USE_CLEARCOAT
    clearcoatNormal = normalize(clearcoatNormal + bent * damageHurt * 0.8);
  #endif
}`;

export interface Bodywork {
  update(damage: Damage): void;
}

/** Call once for a car model, before its shaders are compiled. */
export function createBodywork(car: CarModel, { spec, look }: CarEntry): Bodywork {
  const uniforms = {
    uDamage: { value: new THREE.Vector4() },
    uDamageFrame: { value: new THREE.Matrix4() },
    uDamageBox: { value: new THREE.Vector3(spec.halfWidth, spec.halfLength, -bodyAhead(spec)) },
  };

  const patch = (material: THREE.MeshStandardMaterial, marked: boolean): void => {
    const compile = material.onBeforeCompile.bind(material);
    const key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      compile(shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform mat4 uDamageFrame;\n${PARS}`)
        .replace('#include <begin_vertex>', DENT);
      if (!marked) return;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${PARS}`)
        .replace('#include <color_fragment>', MARKS)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.75, damageScratch);')
        .replace('#include <clearcoat_normal_fragment_maps>', CRUMPLE)
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
          #ifdef USE_CLEARCOAT
            material.clearcoat *= 1.0 - damageScratch;
          #endif`);
    };
    material.customProgramCacheKey = () => `${key}|damage${marked ? '' : '-shape'}`;
    material.needsUpdate = true;
  };

  const materials = new Set<THREE.MeshStandardMaterial>();
  car.body.traverse((object) => {
    if (object instanceof THREE.Mesh && object.material instanceof THREE.MeshStandardMaterial) materials.add(object.material);
  });
  // The wheels keep their shape, even where they share a material with the body.
  car.root.traverse((object) => {
    let parent = object.parent;
    while (parent && parent !== car.body) parent = parent.parent;
    if (!parent && object !== car.body && object instanceof THREE.Mesh) {
      materials.delete(object.material as THREE.MeshStandardMaterial);
    }
  });
  for (const material of materials) {
    const { role } = ruleFor(look, material.name);
    // The cabin stays whole, and glass bends with the body but takes no paint marks.
    if (role !== 'cabin') patch(material, !material.transparent);
  }

  return {
    update(damage) {
      uniforms.uDamage.value.set(damage.front, damage.rear, damage.left, damage.right);
      uniforms.uDamageFrame.value.copy(car.body.matrixWorld).invert();
    },
  };
}
