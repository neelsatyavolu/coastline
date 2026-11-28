/** Builds each tunnel's lining, portals and the ground over the bore with the chunks it falls in. */
import * as THREE from 'three';
import type { Feature, FeatureFactory } from '../../game/feature';
import { CHUNK_LENGTH } from '../chunkTypes';
import { renderOrigin } from '../conditions/shelter';
import { terrainSurface } from '../geology/terrainMaterial';
import { disposeInstances, landmarkMaterial, litInstances, loadSurfaces } from '../landmarks/material';
import { lateralX, roadY } from '../road';
import { sunVisibility, type SunDirection } from '../sunShadow';
import { tunnelsBetween } from '../tunnels';
import { lidGeometry } from './lid';
import { boreGeometry, portalGeometry } from './lining';

export const createTunnels: FeatureFactory = async ({ loader, sky }) => {
  const surfaces = await loadSurfaces(loader);
  const material = landmarkMaterial(surfaces);
  const sun: SunDirection = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z];
  const feature: Feature = {
    update({ originS }) { renderOrigin.s = originS; },
    buildChunk(index, lod) {
      const s0 = index * CHUNK_LENGTH;
      const objects: THREE.Object3D[] = [];
      const owned: THREE.BufferGeometry[] = [];
      const lined: THREE.InstancedMesh[] = [];
      const add = (geometry: THREE.BufferGeometry, lit: number): void => {
        owned.push(geometry);
        const mesh = litInstances(geometry, material, [lit]);
        mesh.castShadow = lod === 0;
        objects.push(mesh);
        lined.push(mesh);
      };
      for (const tunnel of tunnelsBetween(s0, s0 + CHUNK_LENGTH)) {
        const bore = boreGeometry(tunnel, s0, lod);
        if (bore) add(bore, 0);
        for (const [s, facing] of [[tunnel.start, 1], [tunnel.end, -1]] as const) {
          if (s < s0 || s >= s0 + CHUNK_LENGTH) continue;
          const lit = sunVisibility(lateralX(s - 3 * facing, 0), roadY(s) + 6, -(s - 3 * facing), sun);
          add(portalGeometry(s0, s, facing), lit);
        }
        const lid = lidGeometry(tunnel, s0, lod, sun);
        if (lid) {
          owned.push(lid);
          const mesh = new THREE.Mesh(lid, terrainSurface());
          mesh.castShadow = lod === 0;
          mesh.receiveShadow = lod === 0;
          objects.push(mesh);
        }
      }
      if (objects.length === 0) return null;
      return {
        objects,
        dispose() {
          for (const mesh of lined) disposeInstances(mesh);
          for (const geometry of owned) geometry.dispose();
        },
      };
    },
  };
  return feature;
};
