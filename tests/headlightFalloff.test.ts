import * as THREE from 'three';
import { expect, it } from 'vitest';
import '../src/world/conditions/headlights';

it('softens the headlamps close up, in the falloff this version of three uses', () => {
  expect(THREE.ShaderChunk.lights_pars_begin).toContain('decayExponent < 1.5 ? 24.0');
});

it('puts most of the headlamps’ light on the road, under the horizon, and nobody else’s', () => {
  const chunk = THREE.ShaderChunk.lights_pars_begin;
  const shaped = chunk.slice(chunk.indexOf('if ( spotLight.decay < 1.5 )'), chunk.indexOf('light.color *= getDistanceAttenuation( lightDistance, spotLight.distance'));
  expect(shaped).toContain('float rise');
  // Every number is a float: a whole one would not compile.
  expect(shaped.match(/(?<![\w.])\d+(?![\w.])/g)?.filter((n) => n !== '1') ?? []).toEqual([]);
});
