/**
 * The Pacific: a camera-centred surface of rolling swell, chop, surf and
 * glitter. The sea feature feeds it the shoreline and the boats.
 */
import * as THREE from 'three';
import { bindAtmosphere } from './atmosphere';
import { COARSE_GRID, FINE_GRID, snapYaw, spacingPerMetre, waterGeometry, type GridShape } from './sea/grid';
import { chopTexture, foamTexture } from './sea/textures';
import { seaSettings, seaUniforms } from './sea/uniforms';
import { waterFragment } from './sea/waterFragment';
import { waterVertex } from './sea/waterVertex';
import type { Sky } from './sky';

export interface Ocean {
  readonly mesh: THREE.Mesh;
  update(time: number, camera: THREE.Camera): void;
}

export function createOcean(sky: Sky): Ocean {
  seaUniforms.uChop.value = chopTexture();
  seaUniforms.uFoamMap.value = foamTexture();
  const uniforms = {
    ...sky.uniforms,
    ...seaUniforms,
    uSpacing: { value: spacingPerMetre(FINE_GRID) },
    uLight: { value: sky.sunDirection },
    uSunColour: { value: sky.sunColour },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: waterVertex, fragmentShader: waterFragment });
  bindAtmosphere(material.uniforms);

  const geometries = new Map<GridShape, THREE.BufferGeometry>();
  let shape = FINE_GRID;
  const geometryFor = (wanted: GridShape): THREE.BufferGeometry => {
    let geometry = geometries.get(wanted);
    if (!geometry) geometries.set(wanted, (geometry = waterGeometry(wanted)));
    return geometry;
  };
  const mesh = new THREE.Mesh(geometryFor(shape), material);
  mesh.frustumCulled = false;
  // After the land, so hidden water costs nothing; before the sky.
  mesh.renderOrder = 5;
  const forward = new THREE.Vector3();

  return {
    mesh,
    update(time, camera) {
      seaUniforms.uTime.value = time;
      const wanted = seaSettings.low ? COARSE_GRID : FINE_GRID;
      if (wanted !== shape) {
        shape = wanted;
        mesh.geometry = geometryFor(shape);
        uniforms.uSpacing.value = spacingPerMetre(shape);
      }
      camera.getWorldDirection(forward);
      mesh.position.set(camera.position.x, 0, camera.position.z);
      mesh.rotation.y = snapYaw(Math.atan2(-forward.x, -forward.z), shape);
    },
  };
}
