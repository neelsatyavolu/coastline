import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Stage } from '../src/game/scene';
import { applyConditions } from '../src/world/conditions/apply';
import { surfaceGrip } from '../src/world/conditions/grip';
import { lens } from '../src/world/conditions/lens';
import { CONDITIONS, PRESETS, conditionsFromQuery, gripFor } from '../src/world/conditions/presets';
import { atmosphere } from '../src/world/atmosphere';

/** The parts of a stage that conditions touch, built without a GPU. */
function fakeStage(): Stage {
  const scene = new THREE.Scene();
  scene.environmentIntensity = 1.12;
  const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.7, 0.45), 4.9);
  scene.add(sun);
  const skyMap = new THREE.DataTexture(new Float32Array(16), 2, 2, THREE.RGBAFormat, THREE.FloatType);
  const skyMaterial = new THREE.ShaderMaterial({ uniforms: { uSkyMap: { value: skyMap } }, fragmentShader: 'void main() {}' });
  const sky = {
    mesh: new THREE.Mesh(new THREE.BufferGeometry(), skyMaterial),
    sunDirection: new THREE.Vector3(0.6, 0.3, -0.7).normalize(),
    sunColour: new THREE.Color(1, 0.7, 0.45),
    environment: new THREE.Texture(),
    uniforms: { uSkyMap: skyMaterial.uniforms.uSkyMap, uSkyYaw: { value: 0.1 } },
  };
  const road = new THREE.MeshStandardMaterial({ roughness: 1, envMapIntensity: 0.7 });
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.add(new THREE.Mesh(new THREE.BoxGeometry(2, 1.2, 4.6).translate(0, 0.6, 0)));
  root.add(body);
  scene.add(root);
  return {
    scene, sky, materials: { road }, car: { root, body }, features: [],
  } as unknown as Stage;
}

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
});
