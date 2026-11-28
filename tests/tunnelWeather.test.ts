/** The conditions where the road runs under a roof. */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Stage } from '../src/game/scene';
import { applyConditions } from '../src/world/conditions/apply';
import { boxIn, drawVehicleLamps, layoutLamps } from '../src/world/conditions/headlights';
import { PRESETS, type ConditionsId } from '../src/world/conditions/presets';
import { renderOrigin, roofUniform } from '../src/world/conditions/shelter';
import { atmosphere } from '../src/world/atmosphere';
import { tunnelsBetween } from '../src/world/tunnels';
import { fakeStage } from './fakeStage';

const renderer = { domElement: { height: 900 } } as unknown as THREE.WebGLRenderer;
const TUNNEL = tunnelsBetween(0, 40_000)[0]!;
const INSIDE = (TUNNEL.start + TUNNEL.end) / 2;
const OUTSIDE = TUNNEL.start - 2000;
const BONNET = new THREE.Vector3(0, 1.5, -4);
const COCKPIT = new THREE.Vector3(-0.35, 1, 0.4);
let clock = 0;

beforeEach(() => {
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.spyOn(THREE.PMREMGenerator.prototype, 'fromEquirectangular')
    .mockReturnValue({ texture: new THREE.Texture() } as unknown as THREE.WebGLCubeRenderTarget);
  vi.spyOn(THREE.PMREMGenerator.prototype, 'dispose').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  renderOrigin.s = 0;
});

/**
 * Draws the stage in `id` with the car at distance `s`, from a camera just
 * ahead of its nose (so the car's own glows are drawn), driving for `frames`.
 */
function driveAt(id: ConditionsId, s: number, frames = 40, eye = BONNET): Stage {
  const stage = fakeStage();
  applyConditions(stage, id);
  renderOrigin.s = s;
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(eye);
  for (let i = 0; i < frames; i++) {
    clock += 100;
    // The car holds its place on screen while the origin follows it down the road.
    stage.scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    stage.scene.onBeforeRender(renderer, stage.scene, camera, null as never, null as never, null as never);
  }
  return stage;
}

const lampPart = (stage: Stage, index: number): THREE.InstancedBufferGeometry => {
  const lamps = stage.scene.getObjectByName('lamps')!;
  return (lamps.children[index] as THREE.Mesh).geometry as THREE.InstancedBufferGeometry;
};
const glows = (stage: Stage): number => (stage.scene.getObjectByName('lamps')!.visible ? lampPart(stage, 0).instanceCount : 0);
const pools = (stage: Stage): number => (stage.scene.getObjectByName('lamps')!.visible ? lampPart(stage, 1).instanceCount : 0);
const screenRain = (stage: Stage): number =>
  ((stage.scene.getObjectByName('windscreen rain') as THREE.Mesh | undefined)?.material as THREE.ShaderMaterial | undefined)
    ?.uniforms.uRain!.value ?? 0;

describe('headlamps in a tunnel', () => {
  it('come on in golden light, with a pool on the road and no new scene lights', () => {
    expect(glows(driveAt('golden', OUTSIDE))).toBe(0);
    const inside = driveAt('golden', INSIDE);
    expect(glows(inside)).toBe(4);
    expect(pools(inside)).toBe(1);
    // Adding lights would recompile every material as the car reached the portal.
    expect(inside.scene.getObjectByProperty('type', 'SpotLight')).toBeUndefined();
  });

  it('are on just before the portal', () => {
    expect(glows(driveAt('golden', TUNNEL.start - 20))).toBe(4);
  });

  it('light other vehicles inside, not those out in the sun', () => {
    const stage = driveAt('golden', INSIDE, 1);
    const layout = layoutLamps(boxIn(stage.car.body, stage.car.body));
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.5, -4);
    const draw = (ahead: number): number => {
      drawVehicleLamps(new THREE.Matrix4().makeTranslation(0, 0, -ahead), layout);
      stage.scene.onBeforeRender(renderer, stage.scene, camera, null as never, null as never, null as never);
      return glows(stage);
    };
    expect(draw(20)).toBe(8);
    expect(draw(TUNNEL.end - INSIDE + 300)).toBe(4);
  });
});

describe('lamps left over from a tunnel', () => {
  it('are not drawn at the next one', () => {
    const stage = driveAt('golden', INSIDE, 1);
    const layout = layoutLamps(boxIn(stage.car.body, stage.car.body));
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.5, -4);
    const draw = (s: number): void => {
      renderOrigin.s = s;
      clock += 100;
      stage.scene.onBeforeRender(renderer, stage.scene, camera, null as never, null as never, null as never);
    };
    // Added while still lit, then never drawn: the road ahead is open.
    drawVehicleLamps(new THREE.Matrix4().makeTranslation(0, 0, -20), layout);
    draw(OUTSIDE);
    draw(INSIDE);
    expect(glows(stage)).toBe(4);
  });
});

describe('the light of a tunnel’s lamps', () => {
  const lamplight = (stage: Stage): THREE.HemisphereLight | undefined =>
    stage.scene.getObjectByProperty('type', 'HemisphereLight') as THREE.HemisphereLight | undefined;

  it('fills the bore when the sky cannot', () => {
    for (const id of ['dusk', 'night', 'rain', 'fog'] as const) {
      expect(lamplight(driveAt(id, INSIDE, 2))!.intensity, id).toBeGreaterThan(0.4);
      // Out in the open the light stays in the scene, dark, so no material recompiles at a portal.
      expect(lamplight(driveAt(id, OUTSIDE, 2))!.intensity, id).toBe(0);
    }
  });

  it('is not needed in golden light', () => {
    expect(lamplight(driveAt('golden', INSIDE, 2))).toBeUndefined();
    const stage = driveAt('night', INSIDE, 2);
    applyConditions(stage, 'golden');
    expect(lamplight(stage)).toBeUndefined();
  });
});

describe('rain in a tunnel', () => {
  it('stops falling and drying drops leave the windscreen', () => {
    const outside = driveAt('rain', OUTSIDE);
    // From outside a portal 2 km away nothing is roofed.
    expect(roofUniform.value.x).toBeLessThan(roofUniform.value.y);
    expect(glows(outside), 'lamps and their reflections on the wet road').toBe(8);

    const inside = driveAt('rain', INSIDE);
    const roof = roofUniform.value;
    expect(roof.x).toBeCloseTo(INSIDE - TUNNEL.start, 6);
    expect(roof.y).toBeCloseTo(INSIDE - TUNNEL.end, 6);
    expect(screenRain(driveAt('rain', OUTSIDE, 40, COCKPIT))).toBeCloseTo(1, 5);
    expect(screenRain(driveAt('rain', INSIDE, 40, COCKPIT))).toBeLessThan(0.05);
    renderOrigin.s = INSIDE;
    expect(glows(inside), 'a dry road mirrors nothing').toBe(4);
    const rain = inside.scene.getObjectByName('rain')!.children[0] as THREE.Mesh;
    expect((rain.material as THREE.ShaderMaterial).uniforms.uRoof).toBe(roofUniform);
  });

  it('thins the fog under the roof and nowhere else', () => {
    driveAt('fog', INSIDE, 2);
    expect(atmosphere.uHazeDensity.value).toBeLessThan(PRESETS.fog.haze.density * 0.4);
    driveAt('fog', OUTSIDE, 2);
    expect(atmosphere.uHazeDensity.value).toBeCloseTo(PRESETS.fog.haze.density, 8);
  });
});
