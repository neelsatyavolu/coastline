/** Fallen trunks and stumps: scanned meshes lit by the baked sun. */
import * as THREE from 'three';
import { hazed } from '../atmosphere';

export function woodMaterial(source: THREE.MeshStandardMaterial): THREE.Material {
  const material = new THREE.MeshStandardMaterial({
    map: source.map, normalMap: source.normalMap, roughness: 0.95, metalness: 0,
    color: new THREE.Color(1.05, 0.97, 0.88), envMapIntensity: 0.8,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 info;\nvarying float vSun;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSun = info.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSun;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= vSun;
        reflectedLight.directSpecular *= vSun;`);
  };
  material.customProgramCacheKey = () => 'fallen-wood';
  return hazed(material);
}
