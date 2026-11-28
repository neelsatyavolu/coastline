/** Every model, built once while the game loads and shared by all copies. */
import type * as THREE from 'three';
import { windWheel } from '../effects';
import { createKit, type Kit } from '../kit';
import type { ModelName } from '../placement';
import { cow, horse, sheep } from './animals';
import { chapel } from './chapel';
import { HOUSES } from './house';
import { lighthouse } from './lighthouse';
import { CAMPERS, VISITORS, campsite, vista } from './outdoors';
import { ranch } from './ranch';

export interface Model {
  readonly near: THREE.BufferGeometry;
  readonly far: THREE.BufferGeometry;
}

const model = (make: (kit: Kit) => void): Model => {
  const kit = createKit();
  make(kit);
  return { near: kit.build(), far: kit.build(true) };
};

export const ANIMALS = ['cow', 'horse', 'sheep'] as const;
export type Animal = (typeof ANIMALS)[number];

export type Beasts = Record<Animal, THREE.BufferGeometry>;

let beasts: Beasts | null = null;

/** The three animals, built once however many features ask. */
export function buildBeasts(): Beasts {
  beasts ??= { cow: model(cow).near, horse: model(horse).near, sheep: model(sheep).near };
  return beasts;
}

export interface Models {
  /** One or more arrangements of each kind of site. */
  readonly sites: Record<ModelName, readonly Model[]>;
  readonly animals: Beasts;
  readonly wheel: THREE.BufferGeometry;
}

/** Yields between models so loading never freezes the progress bar. */
const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export async function buildModels(): Promise<Models> {
  const joined = (base: (kit: Kit) => void, extras: ReadonlyArray<(kit: Kit) => void>) =>
    extras.map((extra) => (kit: Kit) => {
      base(kit);
      extra(kit);
    });
  const makers: Record<ModelName, ReadonlyArray<(kit: Kit) => void>> = {
    houseCedar: HOUSES[0]!, houseCottage: HOUSES[1]!, houseModern: HOUSES[2]!,
    lighthouse: [lighthouse], ranch: [ranch], chapel: [chapel],
    vista: joined(vista, VISITORS), camp: joined(campsite, CAMPERS),
  };
  const built: Array<[string, Model[]]> = [];
  for (const [name, arrangements] of Object.entries(makers)) {
    const models: Model[] = [];
    for (const make of arrangements) {
      models.push(model(make));
      await breathe();
    }
    built.push([name, models]);
  }
  return {
    sites: Object.fromEntries(built) as Record<ModelName, Model[]>,
    animals: buildBeasts(),
    wheel: model(windWheel).near,
  };
}
