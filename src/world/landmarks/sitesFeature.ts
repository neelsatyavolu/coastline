/** Builds the landmarks on their sites and keeps the moving parts moving. */
import * as THREE from 'three';
import type { Feature, FeatureFactory, FrameContext } from '../../game/feature';
import { hash } from '../../core/noise';
import { CHUNK_LENGTH, type Lod } from '../chunkTypes';
import { sitesBetween, type Site } from '../sites';
import { sunVisibility, type SunDirection } from '../sunShadow';
import { drivewayGeometry } from './driveway';
import { createEffects } from './effects';
import { herd } from './herd';
import { S } from './surfaces';
import { disposeInstances, landmarkMaterial, litInstances, loadSurfaces } from './material';
import { ANIMALS, buildModels } from './models';
import { LAMP_HEIGHT, TOWER } from './models/lighthouse';
import { FIRE } from './models/outdoors';
import { WINDPUMP, WINDPUMP_HUB } from './models/ranch';
import { drivewayFor, modelFor, stanceOf, toWorld, type Stance } from './placement';
import { arrangementFor, tintFor } from './variety';
import { CHIMNEYS } from './models/house';

/** Chunks beyond which animals, flames and smoke are hidden. */
const ANIMAL_REACH = 5;
const LOW_REACH = 2;

interface Moving {
  readonly object: THREE.Object3D;
  readonly kind: 'beam' | 'wheel';
  readonly seed: number;
}

const CHIMNEY_OF: Partial<Record<string, readonly [number, number, number] | null>> = {
  houseCedar: CHIMNEYS[0], houseCottage: CHIMNEYS[1], houseModern: CHIMNEYS[2],
};

export const createSites: FeatureFactory = async ({ loader, sky }): Promise<Feature> => {
  const [surfaces, models] = await Promise.all([loadSurfaces(loader), buildModels()]);
  const time = { value: 0 };
  const still = landmarkMaterial(surfaces, { wind: time });
  const grazing = landmarkMaterial(surfaces, { graze: time });
  const effects = createEffects(time);
  const moving = new Set<Moving>();
  const nearby = new Set<THREE.Object3D>();
  const sun: SunDirection = [sky.sunDirection.x, sky.sunDirection.y, sky.sunDirection.z];

  // Empty stand-ins so every shader is compiled before the first drive.
  const group = new THREE.Group();
  for (const material of [still, grazing]) {
    const standIn = litInstances(models.animals.sheep, material, [0]);
    standIn.count = 0;
    group.add(standIn);
  }
  for (const [geometry, material] of [
    [effects.beamGeometry, effects.beam], [effects.flameGeometry, effects.flame], [effects.smokeGeometry, effects.smoke],
  ] as const) {
    const standIn = new THREE.Mesh(geometry, material);
    standIn.visible = false;
    group.add(standIn);
  }

  const place = (object: THREE.Object3D, position: readonly [number, number, number], yaw: number, s0: number): void => {
    object.position.set(position[0], position[1], position[2] + s0);
    object.rotation.y = yaw;
  };

  const dress = (site: Site, stance: Stance, s0: number, lod: Lod) => {
    const objects: THREE.Object3D[] = [];
    const owned: THREE.InstancedMesh[] = [];
    const movers: Moving[] = [];
    const lit = sunVisibility(stance.x, stance.y + 3.5, stance.z, sun);
    const name = modelFor(site);
    const tint = [tintFor(site, name)];
    const arrangements = models.sites[name];
    const arrangement = arrangements[arrangementFor(site, name, arrangements.length)]!;
    const building = litInstances(arrangement[lod === 0 ? 'near' : 'far'], still, [lit], tint);
    place(building, [stance.x, stance.y, stance.z], stance.yaw, s0);
    building.castShadow = lod === 0;
    objects.push(building);
    owned.push(building);

    const track = drivewayFor(site);
    const ribbons: THREE.InstancedMesh[] = [];
    if (track) {
      const yard = name === 'ranch' || name === 'camp' ? S.dirt : S.gravel;
      const geometry = drivewayGeometry(track, s0, lod, yard);
      const ribbon = litInstances(geometry, still, [sunVisibility(stance.x, stance.y + 1, stance.z, sun)]);
      objects.push(ribbon);
      ribbons.push(ribbon);
    }

    const mover = (object: THREE.Object3D, kind: Moving['kind']): void => {
      objects.push(object);
      movers.push({ object, kind, seed: site.id });
    };
    if (name === 'lighthouse') {
      const beam = new THREE.Mesh(effects.beamGeometry, effects.beam);
      place(beam, toWorld(stance, [TOWER[0], LAMP_HEIGHT, TOWER[2]]), 0, s0);
      mover(beam, 'beam');
    }
    if (name === 'ranch') {
      const wheel = litInstances(models.wheel, still, [lit]);
      place(wheel, toWorld(stance, [WINDPUMP[0], WINDPUMP_HUB, WINDPUMP[2] + 0.55]), stance.yaw, s0);
      wheel.castShadow = lod === 0;
      owned.push(wheel);
      mover(wheel, 'wheel');
    }
    const small: THREE.Object3D[] = [];
    if (lod === 0 && name === 'ranch') {
      const stock = herd(site.id);
      const dummy = new THREE.Object3D();
      for (const kind of ANIMALS) {
        const beasts = stock[kind];
        if (beasts.length === 0) continue;
        const mesh = litInstances(models.animals[kind], grazing, beasts.map(() => lit));
        beasts.forEach((beast, i) => {
          const at = toWorld(stance, [beast.x, 0, beast.z]);
          dummy.position.set(at[0] - stance.x, 0, at[2] - stance.z);
          dummy.rotation.set(0, beast.yaw, 0);
          dummy.scale.setScalar(beast.scale);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        });
        mesh.computeBoundingSphere();
        mesh.position.set(stance.x, stance.y, stance.z + s0);
        mesh.castShadow = true;
        small.push(mesh);
        owned.push(mesh);
      }
    }
    if (lod === 0 && name === 'camp') {
      const at = toWorld(stance, FIRE);
      for (const [geometry, material] of [
        [effects.flameGeometry, effects.flame], [effects.smokeGeometry, effects.smoke],
      ] as const) {
        const mesh = new THREE.Mesh(geometry, material);
        place(mesh, at, 0, s0);
        small.push(mesh);
      }
    }
    const flue = CHIMNEY_OF[name];
    // Most hearths are lit of an evening.
    if (lod === 0 && flue && hash(site.id, 983) < 0.8) {
      const smoke = new THREE.Mesh(effects.smokeGeometry, effects.smoke);
      // The column starts a metre above its origin.
      place(smoke, toWorld(stance, [flue[0], flue[1] - 0.7, flue[2]]), 0, s0);
      smoke.scale.setScalar(0.7);
      smoke.position.y += 0.1;
      small.push(smoke);
    }
    return { objects, small, owned, movers, ribbons };
  };

  return {
    group,
    buildChunk(index, lod) {
      const s0 = index * CHUNK_LENGTH;
      const dressed = sitesBetween(s0, s0 + CHUNK_LENGTH).map((site) => dress(site, stanceOf(site), s0, lod));
      if (dressed.length === 0) return null;
      const movers = dressed.flatMap((d) => d.movers);
      const small = dressed.flatMap((d) => d.small);
      for (const m of movers) moving.add(m);
      for (const o of small) nearby.add(o);
      return {
        objects: [...dressed.flatMap((d) => d.objects), ...small],
        // Buildings stay visible as far as the world does; small things do not.
        dispose() {
          for (const m of movers) moving.delete(m);
          for (const o of small) nearby.delete(o);
          for (const d of dressed) {
            for (const mesh of d.owned) disposeInstances(mesh);
            // A ribbon's buffers belong to it alone, so they go with it.
            for (const ribbon of d.ribbons) {
              ribbon.geometry.dispose();
              ribbon.dispose();
            }
          }
        },
      };
    },
    update(frame: FrameContext) {
      time.value = frame.time;
      for (const { object, kind, seed } of moving) {
        if (kind === 'beam') object.rotation.y = frame.time * 0.55 + seed * 2.1;
        else object.rotation.z = frame.time * 1.5 + seed;
      }
      for (const object of nearby) {
        const z = object.position.z + (object.parent?.position.z ?? 0);
        const reach = frame.quality === 'low' ? LOW_REACH : ANIMAL_REACH;
        object.visible = Math.abs(z - frame.camera.position.z) < reach * CHUNK_LENGTH;
      }
    },
  };
};
