/** Builds the towns, their petrol stations and the gantry signs with the chunks they fall in. */
import * as THREE from 'three';
import type { Feature, FeatureFactory } from '../../game/feature';
import { CHUNK_LENGTH } from '../chunkTypes';
import { disposeInstances, landmarkMaterial, litInstances, loadSurfaces } from '../landmarks/material';
import { sunVisibility, type SunDirection } from '../sunShadow';
import { spot } from './frame';
import { createBoardMaterial } from './gantrySigns';
import { unpack } from './model';
import { createPlacesSource } from './source';

export const createPlaces: FeatureFactory = async ({ loader, sky }) => {
  const surfaces = await loadSurfaces(loader);
  const material = landmarkMaterial(surfaces, { wind: { value: 0 } });
  const boards = await createBoardMaterial();
  const sun: SunDirection = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z];
  const source = createPlacesSource();
  const feature: Feature = {
    update(frame) {
      source.ahead(Math.floor(frame.carS / CHUNK_LENGTH));
    },
    buildChunk(index, lod) {
      const model = source.get(index);
      if (!model) return null;
      const s0 = index * CHUNK_LENGTH;
      const geometry = unpack(lod === 1 ? model.far : model.near);
      const faces = model.boards ? unpack(model.boards) : null;
      const middle = spot(s0, s0 + CHUNK_LENGTH / 2, -20, 4);
      const lit = sunVisibility(middle[0], middle[1], -(s0 + CHUNK_LENGTH / 2), sun);
      const mesh = litInstances(geometry, material, [lit]);
      mesh.castShadow = lod === 0;
      const objects: THREE.Object3D[] = [mesh];
      if (faces) objects.push(new THREE.Mesh(faces, boards.material));
      return {
        objects,
        dispose() {
          disposeInstances(mesh);
          geometry.dispose();
          faces?.dispose();
        },
      };
    },
  };
  return feature;
};
