/** Builds the towns, their petrol stations and the gantry signs with the chunks they fall in. */
import * as THREE from 'three';
import type { Feature, FeatureFactory } from '../../game/feature';
import { CHUNK_LENGTH } from '../chunkTypes';
import { createKit } from '../landmarks/kit';
import { disposeInstances, landmarkMaterial, litInstances, loadSurfaces } from '../landmarks/material';
import { sunVisibility, type SunDirection } from '../sunShadow';
import { townsBetween } from '../towns';
import { spot } from './frame';
import { townInChunk } from './town';
import { gantriesBetween, gantry } from './gantries';
import { boardGeometry, createBoardMaterial } from './gantrySigns';

export const createPlaces: FeatureFactory = async ({ loader, sky }) => {
  const surfaces = await loadSurfaces(loader);
  const material = landmarkMaterial(surfaces, { wind: { value: 0 } });
  const boards = await createBoardMaterial();
  const sun: SunDirection = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z];
  const feature: Feature = {
    buildChunk(index, lod) {
      const s0 = index * CHUNK_LENGTH;
      const towns = townsBetween(s0, s0 + CHUNK_LENGTH);
      const gantries = gantriesBetween(s0, s0 + CHUNK_LENGTH);
      if (towns.length === 0 && gantries.length === 0) return null;
      const kit = createKit();
      for (const town of towns) townInChunk(kit, town, s0);
      for (const g of gantries) gantry(kit, s0, g);
      const faces = gantries.length ? boardGeometry(kit, s0, gantries) : null;
      const geometry: THREE.BufferGeometry = kit.build(lod === 1);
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
