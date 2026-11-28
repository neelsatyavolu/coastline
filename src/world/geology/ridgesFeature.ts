/** Keeps the distant ranges centred on the car as it travels. */
import * as THREE from 'three';
import type { Feature, FeatureFactory } from '../../game/feature';
import { bindAtmosphere } from '../atmosphere';
import { macroNoise } from './macroNoise';

/** Time per frame spent on the next window, in ms. */
const BUDGET = 0.7;
import { RIDGE_STEP, ridgeData, ridgeSteps, type RidgeData } from './ridges';

function ridgeMaterial(): THREE.Material {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.uniforms.uMacro = { value: macroNoise() };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFar;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // Ranges far up and down the coast sink into the haze instead of cutting the sky.
        float ahead = abs((modelMatrix * vec4(position, 1.0)).z - cameraPosition.z);
        transformed.y = mix(transformed.y, min(transformed.y, 40.0), smoothstep(4600.0, 8600.0, ahead));
        vFar = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uMacro;\nvarying vec3 vFar;')
      // Gullies, tree stands and rock streaks that vertex colours can't carry.
      .replace('#include <color_fragment>', `#include <color_fragment>
        float stand = texture(uMacro, vFar.xz / 480.0).a;
        float streak = texture(uMacro, vec2((vFar.x + vFar.z) / 640.0, vFar.y / 160.0)).b;
        diffuseColor.rgb *= (0.55 + stand * 0.9) * (0.75 + streak * 0.5);`);
  };
  material.customProgramCacheKey = () => 'geology-ridges';
  return material;
}

export const ridgesFeature: FeatureFactory = async (): Promise<Feature> => {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), ridgeMaterial());
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  let built: number | null = null;
  let job: { readonly base: number; readonly steps: Generator<void, RidgeData> } | null = null;

  const show = (base: number, data: RidgeData): void => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(data.colour, 3));
    geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
    geometry.computeVertexNormals();
    mesh.geometry.dispose();
    mesh.geometry = geometry;
    built = base;
  };

  const advance = (carS: number): void => {
    const base = Math.floor(carS / RIDGE_STEP) * RIDGE_STEP;
    if (base === built) {
      job = null;
      return;
    }
    // At the start and after a long jump there is nothing sensible to keep showing.
    if (built === null || Math.abs(base - built) > RIDGE_STEP) {
      job = null;
      show(base, ridgeData(base));
      return;
    }
    if (job?.base !== base) job = { base, steps: ridgeSteps(base) };
    const until = performance.now() + BUDGET;
    do {
      const step = job.steps.next();
      if (step.done) {
        show(base, step.value);
        job = null;
        return;
      }
    } while (performance.now() < until);
  };

  return {
    group: mesh,
    update({ carS, originS }) {
      advance(carS);
      const z = -((built ?? 0) - originS);
      if (mesh.position.z !== z) {
        mesh.position.z = z;
        mesh.updateMatrix();
      }
    },
  };
};
