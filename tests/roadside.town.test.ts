import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import type { Breakable, Breakables } from '../src/patrol/town/breakables';
import { plantFurniture } from '../src/patrol/town/furniture';
import { nearestRoad } from '../src/patrol/town/ground';
import { plantHouses } from '../src/patrol/town/houses';
import { carriageway } from '../src/patrol/town/junction';
import { town } from '../src/patrol/town/layout';
import { project } from '../src/patrol/town/path';
import { utilityLines } from '../src/patrol/town/poles';
import type { Instanced } from '../src/patrol/town/rings';
import { plantLamps } from '../src/patrol/town/streetLights';
import { plantSignals } from '../src/patrol/town/trafficSignals';

/** Everything that can be knocked over, by what put it there. */
function planted(): Map<string, Breakable[]> {
  const t = town();
  const all = new Map<string, Breakable[]>();
  const into = (name: string): Breakables => {
    const list: Breakable[] = [];
    all.set(name, list);
    return { add: (thing) => { list.push(thing); }, smash: () => [], restore: () => false };
  };
  const instanced = (() => () => 0) as unknown as Instanced;
  const paint = new THREE.MeshStandardMaterial(), stone = new THREE.Texture(), group = new THREE.Group();
  const mouths = plantHouses(t, { instanced, shrub: () => {}, breakables: into('houses'), stone, grass: { map: stone, normalMap: stone } });
  plantSignals(t, group, instanced, paint, into('signals'));
  utilityLines(t, mouths, instanced, into('poles'));
  plantLamps(t, group, instanced, paint, mouths, into('lamps'));
  plantFurniture(t, instanced, paint, stone, into('furniture'), mouths);
  return all;
}

describe('things beside the road', () => {
  it('never stand on the asphalt', () => {
    const t = town();
    const on: string[] = [];
    for (const [name, things] of planted()) {
      expect(things.length, name).toBeGreaterThan(20);
      for (const thing of things) {
        const hit = nearestRoad(thing.x, thing.z);
        if (!hit) continue;
        // The nearest centreline may be a side street's while the thing stands on the wider road it joins.
        const { from, to } = t.roads[hit.road]!;
        for (const id of new Set([hit.road, ...t.nodes[from]!.roads, ...t.nodes[to]!.roads])) {
          const road = t.roads[id]!;
          const over = carriageway(road) - project(road.path, thing.x, thing.z).distance;
          if (road.cls !== 'highway' && over > 0) on.push(`${name} ${thing.kind} ${thing.x.toFixed(0)}, ${thing.z.toFixed(0)}: ${over.toFixed(1)} m in`);
        }
      }
    }
    expect(on).toEqual([]);
  });
});
