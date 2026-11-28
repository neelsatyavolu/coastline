/**
 * Weathered concrete and timber for the roadside structures. Both read the
 * chunk-local position, whose repeats divide the chunk length so that
 * neighbouring chunks join, and a per-vertex `mark` set by `structures.ts`.
 */
import * as THREE from 'three';
import { bindAtmosphere } from './atmosphere';
import type { Surfaces } from './landmarks/material';
import { Layer } from './landmarks/surfaces';

interface Finish {
  readonly key: string;
  readonly colour: number;
  readonly roughness: number;
  /** Sets `vec2 tile` (texture coordinate) and tints `diffuseColor`. */
  readonly surface: string;
  readonly layer: number;
  /** How far the photograph's relief tilts the normal. */
  readonly bump: number;
}

function weathered(surfaces: Surfaces, finish: Finish): THREE.Material {
  const material = new THREE.MeshStandardMaterial({ color: finish.colour, roughness: finish.roughness });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, { uSurface: { value: surfaces.colour }, uSurfaceNormal: { value: surfaces.normal } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 mark;
        varying vec2 vMark;
        varying vec3 vSpot;
        varying vec3 vFace;
        varying vec3 vAcross;
        varying vec3 vUpward;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vMark = mark;
        vSpot = position;
        vFace = normal;
        // The texture's own axes, chosen by which way the face looks.
        vec3 face = abs(normal);
        vec3 acrossAxis = face.x > max(face.y, face.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
        vec3 upAxis = face.y > max(face.x, face.z) ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
        vAcross = normalMatrix * acrossAxis;
        vUpward = normalMatrix * upAxis;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray;
        uniform sampler2DArray uSurface;
        uniform sampler2DArray uSurfaceNormal;
        varying vec2 vMark;
        varying vec3 vSpot;
        varying vec3 vFace;
        varying vec3 vAcross;
        varying vec3 vUpward;
        vec2 tile;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 face = abs(normalize(vFace));
        bool flatFace = face.y > max(face.x, face.z);
        // Metres across and up whichever face this is.
        vec2 plane = vec2(face.x > max(face.y, face.z) ? vSpot.z : vSpot.x, flatFace ? vSpot.z : vSpot.y);
        ${finish.surface}`)
      .replace('#include <normal_fragment_maps>', `
        vec3 relief = texture(uSurfaceNormal, vec3(tile, ${finish.layer.toFixed(1)})).xyz * 2.0 - 1.0;
        normal = normalize(normal + (vAcross * relief.x + vUpward * relief.y) * ${finish.bump.toFixed(2)});`);
  };
  material.customProgramCacheKey = () => finish.key;
  return material;
}

export function concreteMaterial(surfaces: Surfaces): THREE.Material {
  const layer = Layer.plaster;
  return weathered(surfaces, {
    key: 'structure-concrete', colour: 0xaea28d, roughness: 0.93, layer, bump: 0.9,
    surface: /* glsl */ `
      tile = plane / 2.0;
      float lift = vMark.y;
      float grain = texture(uSurface, vec3(tile, ${layer.toFixed(1)})).g * 2.0 - 1.0;
      // The same photograph far larger gives blotches; the stone layer gives pitting.
      float blotch = texture(uSurface, vec3(plane / 12.0 + 0.37, ${layer.toFixed(1)})).g * 2.0 - 1.0;
      float pits = texture(uSurface, vec3(plane / 6.0, ${Layer.stone.toFixed(1)})).g * 2.0 - 1.0;
      diffuseColor.rgb *= clamp(1.0 + grain * 1.5 + blotch * 1.3 + pits * 0.16, 0.5, 1.4);
      if (!flatFace) {
        // Rain streaks run down every upright face, thickest below the ledges.
        float run = texture(uSurface, vec3(plane.x / 2.4, lift / 24.0, ${Layer.timber.toFixed(1)})).g * 2.0 - 1.0;
        float below = max(max(
          smoothstep(-0.4, 0.0, lift - 0.72) * step(lift, 0.72),
          smoothstep(-1.4, 0.0, lift + 0.42) * step(lift, -0.42)), 0.45);
        float streak = smoothstep(0.02, -0.3, run) * below;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.52, 0.5, 0.45), streak);
        // Formwork joints on the big pours.
        if (lift < -1.2) {
          float pour = abs(fract(lift / 1.6) - 0.5) * 1.6;
          diffuseColor.rgb *= 1.0 - 0.22 * (1.0 - smoothstep(0.012, 0.012 + fwidth(lift) * 1.5, pour));
        }
        // Balusters sit in the shade of the coping above and the plinth below.
        float between = step(0.16, lift) * step(lift, 0.72);
        diffuseColor.rgb *= 1.0 - between * (0.34 * smoothstep(0.48, 0.72, lift) + 0.2 * smoothstep(0.32, 0.16, lift));
      }
      // Undersides never see the sky, and the damp foot of the canyon grows moss.
      if (vFace.y < -0.5) diffuseColor.rgb *= 0.6;
      float damp = smoothstep(-9.0, -21.0, lift + blotch * 8.0);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.5, 0.58, 0.34), damp);`,
  });
}

export function timberMaterial(surfaces: Surfaces): THREE.Material {
  const layer = Layer.timber;
  return weathered(surfaces, {
    key: 'structure-timber', colour: 0x85776a, roughness: 0.94, layer, bump: 0.8,
    surface: /* glsl */ `
      bool upright = vMark.x >= 2.0;
      float seed = fract(vMark.x);
      // The photograph's grain runs up its height, so rails turn it along the road.
      tile = upright
        ? vec2((vSpot.x + vSpot.z) / 0.7 + seed, vSpot.y / 2.4)
        : vec2((vSpot.y + vSpot.x) / 0.7 + seed, vSpot.z / 2.4 + seed);
      float grain = texture(uSurface, vec3(tile, ${layer.toFixed(1)})).g * 2.0 - 1.0;
      diffuseColor.rgb *= clamp(1.0 + grain * 1.5, 0.35, 1.6);
      // Some lengths are silvered by salt, some still brown.
      diffuseColor.rgb *= mix(vec3(0.82, 0.74, 0.64), vec3(1.14, 1.15, 1.17), seed);
      if (upright) diffuseColor.rgb *= mix(0.42, 1.0, smoothstep(0.02, 0.5, vMark.y + grain * 0.12));
      else if (vFace.y < -0.5) diffuseColor.rgb *= 0.62;
      // Sawn tops weather pale.
      if (upright && vFace.y > 0.5) diffuseColor.rgb *= 1.25;`,
  });
}
