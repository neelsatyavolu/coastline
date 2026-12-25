/**
 * One shader for every vehicle: the vertex says which part it belongs to, the
 * instance says its paint, how much sun reaches it and which lamps are lit.
 */
import * as THREE from 'three';
import { bindAtmosphere } from '../../world/atmosphere';
import type { TrafficAssets } from './assets';
import { PART_LOOKS } from './parts';

export interface VehicleMaterials {
  readonly body: THREE.MeshPhysicalMaterial;
  /** The same, drawn from both sides, for the downloaded cars' open shells. */
  readonly shell: THREE.MeshPhysicalMaterial;
  readonly glass: THREE.MeshStandardMaterial;
  readonly shadow: THREE.MeshBasicMaterial;
  /** Seconds, for the hazard lamps. */
  readonly time: { value: number };
}

const VERTEX_HEAD = /* glsl */ `
attribute vec2 _surf;
attribute vec3 aPaint;
attribute vec4 aState;
flat varying float vPart;
varying float vOcclusion;
varying vec3 vPaint;
varying vec4 vState;
varying vec2 vPlate;`;

const VERTEX_BODY = /* glsl */ `
vPart = _surf.y;
vOcclusion = _surf.x / 255.0;
vPaint = aPaint;
vState = aState;
vPlate = uv;`;

const part = (parts: readonly string[], name: string): number => {
  const index = parts.indexOf(name);
  if (index < 0) throw new Error(`The traffic models define no part called "${name}".`);
  return index;
};

export function createVehicleMaterials(assets: TrafficAssets): VehicleMaterials {
  const looks = assets.parts.map((name) => {
    const look = PART_LOOKS[name];
    if (!look) throw new Error(`No material is defined for the vehicle part "${name}".`);
    return look;
  });
  const id = (name: string): number => part(assets.parts, name);
  const time = { value: 0 };
  const uniforms = {
    uPartColour: { value: looks.map((l) => new THREE.Vector3(l[0], l[1], l[2])) },
    uPartSurf: { value: looks.map((l) => new THREE.Vector3(l[3], l[4], l[5])) },
    uPlates: { value: assets.plates },
    uBlink: time,
  };

  const body = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 1, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.2,
  });
  body.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        uniform vec3 uPartColour[${looks.length}];
        uniform vec3 uPartSurf[${looks.length}];
        uniform sampler2D uPlates;
        uniform float uBlink;
        flat varying float vPart;
        varying float vOcclusion;
        varying vec3 vPaint;
        varying vec4 vState;
        varying vec2 vPlate;`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        int partId = int(vPart + 0.5);
        vec3 look = uPartSurf[partId];
        diffuseColor.rgb = uPartColour[partId];
        if (partId == ${id('paint')}) {
          // Metallic flop: the flakes darken as the panel turns away.
          float facing = abs(dot(normalize(vNormal), normalize(vViewPosition)));
          diffuseColor.rgb = vPaint * mix(0.5, 1.12, facing * facing);
        }
        vec3 plate = texture2D(uPlates, vec2(vPlate.x, (vState.z + clamp(vPlate.y, 0.01, 0.99)) / ${assets.plateRows.toFixed(1)})).rgb;
        if (partId == ${id('plate')}) diffuseColor.rgb = plate;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = look.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = look.y;')
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        material.clearcoat *= look.z;`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        if (partId == ${id('headlamp')}) totalEmissiveRadiance = vec3(1.0, 0.9, 0.74) * 0.16 * step(0.0, vState.y);
        if (partId == ${id('drl')}) totalEmissiveRadiance = vec3(0.86, 0.93, 1.0) * 1.8 * step(0.0, vState.y);
        if (partId == ${id('taillamp')}) totalEmissiveRadiance = vec3(1.0, 0.012, 0.004) * (0.3 + vState.y * 4.6) * step(0.0, vState.y);
        if (partId == ${id('amber')}) totalEmissiveRadiance = vec3(1.0, 0.36, 0.0) * vState.w * 4.5 * step(0.5, fract(uBlink * 1.4));`)
      .replace('#include <lights_fragment_end>', /* glsl */ `#include <lights_fragment_end>
        float sunReach = vState.x * mix(1.0, vOcclusion, 0.45);
        reflectedLight.directDiffuse *= sunReach;
        reflectedLight.directSpecular *= sunReach;
        reflectedLight.indirectDiffuse *= vOcclusion;
        reflectedLight.indirectSpecular *= mix(1.0, vOcclusion, 0.9);
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect *= sunReach;
          clearcoatSpecularIndirect *= mix(1.0, vOcclusion, 0.9);
        #endif`);
  };
  body.customProgramCacheKey = () => 'traffic-body';

  const glass = new THREE.MeshStandardMaterial({
    color: 0x0b1418, roughness: 0.025, metalness: 0, envMapIntensity: 1.2, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  glass.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aState;\nvarying float vSun;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSun = aState.x;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSun;')
      .replace('#include <opaque_fragment>', /* glsl */ `
        float graze = pow(1.0 - saturate(abs(dot(normal, normalize(vViewPosition)))), 3.0);
        float cover = mix(0.58, 0.95, graze);
        // Reflections keep their full strength however clear the pane is.
        vec3 shine = reflectedLight.directSpecular * vSun + reflectedLight.indirectSpecular * (1.5 + graze * 3.0);
        gl_FragColor = vec4(shine + (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * cover, cover);`);
  };
  glass.customProgramCacheKey = () => 'traffic-glass';

  const shell = body.clone();
  Object.assign(shell, {
    side: THREE.DoubleSide, onBeforeCompile: body.onBeforeCompile, customProgramCacheKey: body.customProgramCacheKey,
  });

  const shadow = new THREE.MeshBasicMaterial({
    map: assets.shadow, blending: THREE.MultiplyBlending, premultipliedAlpha: true, transparent: true,
    depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3,
    polygonOffsetUnits: -8,
  });

  return { body, shell, glass, shadow, time };
}
