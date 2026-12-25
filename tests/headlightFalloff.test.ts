import * as THREE from 'three';
import { expect, it } from 'vitest';
import '../src/world/conditions/headlights';

it('softens the headlamps close up, in the falloff this version of three uses', () => {
  expect(THREE.ShaderChunk.lights_pars_begin).toContain('decayExponent < 1.5 ? 24.0');
});
