import { afterEach, describe, expect, it, vi } from 'vitest';
import { faceKey, paintSignAtlas } from '../src/world/landmarks/roadside/signAtlas';
import { signsBetween } from '../src/world/landmarks/roadside/schedule';

/** A canvas context that accepts every call; only the packing is under test. */
const anything = (): unknown => new Proxy(function () {} as object, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : anything()),
  apply: () => anything(),
  set: () => true,
});

describe('sign atlas', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('holds every face the road asks for', async () => {
    vi.stubGlobal('document', {
      fonts: { load: async () => [] },
      createElement: () => ({ getContext: () => anything() }),
    });
    const atlas = await paintSignAtlas(1);
    for (const sign of signsBetween(0, 62_000)) expect(() => atlas.cell(faceKey(sign.face))).not.toThrow();
  });
});
