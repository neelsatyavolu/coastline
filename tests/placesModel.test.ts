import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH } from '../src/world/chunkTypes';
import { createKit } from '../src/world/landmarks/kit';
import { gantriesBetween } from '../src/world/places/gantries';
import { buildPlacesModel, hasPlaces, transferables, unpack } from '../src/world/places/model';
import { createPlacesSource } from '../src/world/places/source';
import { townInChunk } from '../src/world/places/town';
import { townsBetween } from '../src/world/towns';

const town = townsBetween(0, 20_000)[0]!;
const townChunk = Math.floor((town.streetStart + 20) / CHUNK_LENGTH);

describe('place models', () => {
  it('match what the kit builds in place, near and far', () => {
    const model = buildPlacesModel(townChunk)!;
    const kit = createKit();
    const s0 = townChunk * CHUNK_LENGTH;
    for (const t of townsBetween(s0, s0 + CHUNK_LENGTH)) townInChunk(kit, t, s0);
    if (gantriesBetween(s0, s0 + CHUNK_LENGTH).length === 0) {
      const near = kit.build(false);
      const far = kit.build(true);
      expect(Array.from(unpack(model.near).getAttribute('position').array)).toEqual(Array.from(near.getAttribute('position').array));
      expect(unpack(model.far).getAttribute('position').count).toBe(far.getAttribute('position').count);
    }
    expect(unpack(model.far).getAttribute('position').count).toBeLessThan(unpack(model.near).getAttribute('position').count);
    for (const name of ['position', 'normal', 'color', 'uv', 'surf', 'sway']) expect(model.near.attributes[name]).toBeDefined();
    expect(model.near.radius).toBeGreaterThan(10);
  });

  it('are null for open coast, and hand over every buffer once', () => {
    let empty = 0;
    while (hasPlaces(empty)) empty++;
    expect(buildPlacesModel(empty)).toBeNull();
    const model = buildPlacesModel(townChunk)!;
    const buffers = transferables(model);
    expect(new Set(buffers).size).toBe(buffers.length);
    expect(buffers.length).toBeGreaterThanOrEqual(12);
  });

  it('are built in place when no worker has them ready', () => {
    const source = createPlacesSource();
    source.ahead(townChunk);
    expect(source.get(townChunk)?.index).toBe(townChunk);
  });
});
