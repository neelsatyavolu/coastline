/**
 * Scanned rock, matched in colour to the terrain, darkened and weeded at the
 * waterline, with turf creeping over ledges that face the sky.
 */
import * as THREE from 'three';
import { bindAtmosphere } from '../atmosphere';
import { macroNoise } from './macroNoise';
import type { RockModel } from './rockModels';
import type { RockShape } from './rockShapes';

export function rockMaterial(model: RockModel, shape: RockShape, turf: THREE.Texture): THREE.Material {
  const material = new THREE.MeshStandardMaterial({
    map: model.map, normalMap: model.normalMap, roughness: 0.94, metalness: 0, envMapIntensity: 1.05,
  });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, {
      uGain: { value: new THREE.Vector3(...shape.gain) }, uTurf: { value: turf }, uMacro: { value: macroNoise() },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        // x: tint, y: how much turf may grow, z: baked sun.
        attribute vec3 info;
        varying vec3 vInfo;
        varying vec3 vRockWorld;
        varying float vUp;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vInfo = info;
        vRockWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        mat3 turn = mat3(instanceMatrix);
        vec3 upright = turn * (objectNormal / vec3(dot(turn[0], turn[0]), dot(turn[1], turn[1]), dot(turn[2], turn[2])));
        vUp = normalize(upright).y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uGain;
        uniform sampler2D uTurf, uMacro;
        varying vec3 vInfo;
        varying vec3 vRockWorld;
        varying float vUp;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 stone = diffuseColor.rgb * uGain;
        // Pulled towards the warm grey of the terrain's strata.
        float value = dot(stone, vec3(0.3, 0.5, 0.2));
        stone = mix(value * vec3(1.14, 0.98, 0.82), stone, 0.5);
        vec4 patchy = texture(uMacro, vec2(vRockWorld.x + vRockWorld.y, vRockWorld.z) / 60.0);
        // The same tilted strata as the ground, so bands run straight across both.
        float warp = texture(uMacro, vRockWorld.xz / 480.0).g;
        float tilt = vRockWorld.y / 38.0 + warp * 0.32 + (vRockWorld.x - vRockWorld.z) / 640.0;
        float band = texture(uMacro, vec2(tilt, 0.37)).b;
        stone *= mix(0.68, 1.16, smoothstep(0.28, 0.7, band)) * (0.76 + vInfo.x * 0.46 + patchy.r * 0.28);
        float splash = vRockWorld.y + (patchy.g - 0.5) * 1.6;
        float weed = smoothstep(1.8, 0.8, splash) * smoothstep(0.35, 0.7, patchy.b);
        float streak = texture(uMacro, vec2((vRockWorld.x + vRockWorld.z) / 24.0, vRockWorld.y / 120.0)).g;
        stone *= 1.0 - 0.35 * smoothstep(0.62, 0.85, streak);
        stone = mix(stone, vec3(0.025, 0.045, 0.012), weed * 0.75);
        stone *= mix(0.34, 1.0, smoothstep(0.4, 2.9, splash));
        float grown = vInfo.y * smoothstep(0.5, 0.82, vUp + (patchy.a - 0.5) * 0.5) * smoothstep(3.0, 7.0, vRockWorld.y);
        if (grown > 0.001) {
          vec3 sward = texture(uTurf, vRockWorld.xz / 6.0).rgb * vec3(0.95, 1.0, 0.56) * (0.7 + patchy.g);
          stone = mix(stone, sward, grown);
        }
        diffuseColor.rgb = stone;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= vInfo.z;
        reflectedLight.directSpecular *= vInfo.z;`);
  };
  material.customProgramCacheKey = () => `geology-rock-${model.normalMap ? 'n' : ''}`;
  return material;
}
