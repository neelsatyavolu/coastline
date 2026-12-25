/** Turns a car model's source materials into the game's, by the roles in its look. */
import * as THREE from 'three';
import { atmosphere, bindAtmosphere } from '../world/atmosphere';
import type { CarLook, MaterialRole, MaterialRule } from './catalog/types';

type Standard = THREE.MeshStandardMaterial;

export interface Refined {
  readonly material: THREE.Material;
  readonly role: MaterialRole;
  readonly castShadow: boolean;
}

const CASTS: Readonly<Record<MaterialRole, boolean>> = {
  paint: true, tyre: true, metal: true, trim: true, glass: false, cabin: false, lamp: false, hidden: false,
};

export function ruleFor(look: CarLook, name: string): MaterialRule {
  return look.materials.find((rule) => rule.match.test(name)) ?? { match: /./, role: 'trim' };
}

function paintOf(source: Standard, colour: number): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    map: source.map, normalMap: source.normalMap, color: colour, metalness: 0.32, roughness: 0.34,
    clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.25, side: source.side,
  });
  // The weave under the paint is only a hint beneath the lacquer.
  material.normalScale.copy(source.normalScale).multiplyScalar(0.16);
  return material;
}

function shape(source: Standard, rule: MaterialRule, paint: number): Standard {
  const tune = rule.tune ?? {};
  let material = source;
  switch (rule.role) {
    case 'paint':
      material = paintOf(source, paint);
      break;
    case 'glass':
      return new THREE.MeshStandardMaterial({
        color: tune.color ?? 0x131a1f, metalness: 0.2, roughness: 0.035,
        transparent: true, opacity: tune.opacity ?? 0.2, depthWrite: false, envMapIntensity: 1.6,
      });
    case 'tyre':
      material.metalness = 0;
      material.roughness = 0.88;
      break;
    case 'metal':
      material.envMapIntensity = 1.3;
      break;
    case 'cabin':
      // Trim, cloth and weave inside a closed cabin: matte, and shaded from the sky.
      material.metalness = 0.08;
      material.roughness = Math.max(0.62, material.roughness);
      material.envMapIntensity = 0.5;
      break;
    default:
      break;
  }
  if (tune.noMap) material.map = null;
  if (tune.color !== undefined) material.color.set(tune.color);
  if (tune.metalness !== undefined) material.metalness = tune.metalness;
  if (tune.roughness !== undefined) material.roughness = tune.roughness;
  if (tune.envMapIntensity !== undefined) material.envMapIntensity = tune.envMapIntensity;
  if (tune.opacity !== undefined) material.opacity = tune.opacity;
  return material;
}

/** Car materials are lit by the sun only where `sun.value` says it reaches the car. */
function shade(material: Standard, sun: { value: number }, paint: boolean, spill?: THREE.Color): void {
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.uniforms.uCarSun = sun;
    shader.uniforms.uCabinFill = cabinFill;
    // The haze colour follows the sky through the day and the weather.
    shader.uniforms.uCabinSky = atmosphere.uHazeNear;
    if (spill) {
      shader.uniforms.uLightBar = { value: spill };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uLightBar;')
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          // Soft light reflected by the windscreen, strongest on the tops of the controls.
          float bounce = max(0.0, dot(normal, vec3(0.0, 0.92, 0.39)));
          reflectedLight.indirectDiffuse += diffuseColor.rgb * (vec3(0.10, 0.14, 0.20) + uLightBar * bounce);`);
    }
    // Seen from inside the cabin, the paint's far face is bare carbon, not mirrored lettering.
    if (paint && material.normalMap) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        if (!gl_FrontFacing) outgoingLight = vec3(0.006 + abs(texture2D(normalMap, vNormalMapUv).x - 0.5) * 0.13);
        #include <opaque_fragment>`);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uCarSun;\nuniform float uCabinFill;\nuniform vec3 uCabinSky;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // Strongest on faces turned up and back towards the driver, from the glass ahead.
        float towardsGlass = max(dot(normal, vec3(0.0, 0.55, 0.84)), 0.0);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * uCabinSky * uCabinFill * (0.3 + 0.7 * towardsGlass);
        reflectedLight.directDiffuse *= uCarSun;
        reflectedLight.directSpecular *= uCarSun;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect *= uCarSun;
        #endif`);
  };
  material.customProgramCacheKey = () => (spill ? 'patrol-cabin' : paint ? 'car-paint' : 'car');
}

/**
 * Daylight spilling through the windscreen onto the cabin, 0 outside the
 * cockpit view. Sky-coloured and soft, strongest on faces turned towards the
 * glass, and fading with the sky.
 */
export const cabinFill = { value: 0 };

export function refine(source: Standard, look: CarLook, paint: number, sun: { value: number }, spill?: THREE.Color): Refined {
  const rule = ruleFor(look, source.name);
  const material = shape(source, rule, paint);
  material.name = source.name;
  shade(material, sun, rule.role === 'paint', rule.role === 'cabin' ? spill : undefined);
  return { material, role: rule.role, castShadow: rule.shadow ?? CASTS[rule.role] };
}

/** Every texture a material holds, for disposal. */
export function texturesOf(material: THREE.Material): THREE.Texture[] {
  return Object.values(material).filter((value): value is THREE.Texture => value instanceof THREE.Texture);
}
