import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Stage } from '../src/game/scene';
import { applyConditions } from '../src/world/conditions/apply';
import { surfaceGrip } from '../src/world/conditions/grip';
import { lens } from '../src/world/conditions/lens';
import { CONDITIONS, PRESETS, conditionsFromQuery, gripFor } from '../src/world/conditions/presets';
import { atmosphere } from '../src/world/atmosphere';
import { fakeStage } from './fakeStage';

/** Every value a preset may change, as plain numbers. */
function snapshot(stage: Stage): unknown {
  const sun = stage.scene.children.find((c): c is THREE.DirectionalLight => c instanceof THREE.DirectionalLight)!;
  const road = stage.materials.road as THREE.MeshStandardMaterial;
  const haze = Object.fromEntries(Object.entries(atmosphere).map(([k, u]) => [k, (u.value as { toArray?: () => number[] }).toArray?.() ?? u.value]));
  const lights: string[] = [];
  stage.scene.traverse((o) => { if (o instanceof THREE.Light && o.visible) lights.push(o.type); });
  return {
    sun: [sun.color.toArray(), sun.intensity],
    sunColour: stage.sky.sunColour.toArray(),
    environment: stage.scene.environmentIntensity,
    skyMap: stage.sky.uniforms.uSkyMap.value.uuid,
    haze,
    road: [road.roughness, road.envMapIntensity, road.color.toArray()],
    lens: Object.fromEntries(Object.entries(lens).map(([k, u]) => [k, u.value])),
    grip: surfaceGrip.value,
    lights,
  };
}

describe('conditions', () => {
  it('lists the five conditions and parses the query switch', () => {
    expect(CONDITIONS).toEqual(['golden', 'dusk', 'night', 'rain', 'fog']);
    expect(conditionsFromQuery('?mute&conditions=night')).toBe('night');
    expect(conditionsFromQuery('?conditions=storm')).toBe('golden');
    expect(conditionsFromQuery('')).toBe('golden');
  });

  it('takes grip away in the wet', () => {
    expect(gripFor('rain')).toBe(0.8);
    expect(gripFor('fog')).toBe(0.95);
    for (const id of ['golden', 'dusk', 'night'] as const) expect(gripFor(id)).toBe(1);
  });

  it('never moves the sun, which the terrain shadows are baked from', () => {
    const stage = fakeStage();
    const before = stage.sky.sunDirection.clone();
    for (const id of CONDITIONS) {
      applyConditions(stage, id);
      expect(stage.sky.sunDirection.toArray()).toEqual(before.toArray());
    }
    // The haze is shared by every stage, so leave it golden for the next test.
    applyConditions(stage, 'golden');
    for (const preset of Object.values(PRESETS)) expect(preset).not.toHaveProperty('sunDirection');
  });

  it('puts every light, haze and material value back for golden', () => {
    const stage = fakeStage();
    const golden = JSON.stringify(snapshot(stage));
    applyConditions(stage, 'night');
    expect(JSON.stringify(snapshot(stage))).not.toBe(golden);
    expect(surfaceGrip.value).toBe(1);
    applyConditions(stage, 'rain');
    expect(surfaceGrip.value).toBe(0.8);
    applyConditions(stage, 'night');
    applyConditions(stage, 'golden');
    expect(JSON.stringify(snapshot(stage))).toBe(golden);
  });

  it('lights the lamps after dark and in bad weather but not in golden light', () => {
    expect(PRESETS.dusk.lamps).toBeGreaterThan(0);
    expect(PRESETS.night.lamps).toBe(1);
    expect(PRESETS.rain.lamps).toBeGreaterThan(0);
    expect(PRESETS.fog.lamps).toBeGreaterThan(0);
    expect(PRESETS.rain.rain).toBeGreaterThan(0);
    expect(PRESETS.night.rain).toBe(0);
  });

  it("lights a town's streets whenever its lamps are on, by less where the ground is brighter", () => {
    const stage = fakeStage();
    const pools = (['fog', 'rain', 'dusk', 'night'] as const).map((id) => { applyConditions(stage, id); return lens.uPools.value; });
    expect(pools[0]).toBeGreaterThan(0.05);
    expect(pools).toEqual([...pools].sort((a, b) => a - b));
    expect(pools.at(-1)).toBe(1);
    applyConditions(stage, 'golden');
    expect(lens.uPools.value).toBe(0);
  });
});
