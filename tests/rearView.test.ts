/** The rear-view mirror in the conditions of `world/conditions/`. */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aimMirror, createMirrorGlass } from '../src/camera/mirror';
import { mirrorTint } from '../src/car/mirrorGlass';
import type { Stage } from '../src/game/scene';
import { applyConditions } from '../src/world/conditions/apply';
import { boxIn, drawVehicleLamps, layoutLamps } from '../src/world/conditions/headlights';
import { lens } from '../src/world/conditions/lens';
import { fakeStage } from './fakeStage';

const renderer = { domElement: { height: 900 } } as unknown as THREE.WebGLRenderer;
let clock = 0;

beforeEach(() => {
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.spyOn(THREE.PMREMGenerator.prototype, 'fromEquirectangular')
    .mockReturnValue({ texture: new THREE.Texture() } as unknown as THREE.WebGLCubeRenderTarget);
  vi.spyOn(THREE.PMREMGenerator.prototype, 'dispose').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

/** One drawing of the scene, as three.js starts it. */
function draw(stage: Stage, camera: THREE.Camera): void {
  stage.scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  stage.scene.onBeforeRender(renderer, stage.scene, camera, null as never, null as never, null as never);
}

function cameras(stage: Stage): { cockpit: THREE.PerspectiveCamera; rear: THREE.PerspectiveCamera; follow: () => void } {
  const cockpit = new THREE.PerspectiveCamera(70, 1.6);
  const rear = new THREE.PerspectiveCamera();
  const follow = (): void => {
    cockpit.position.set(-0.35, 1, 0.4).applyMatrix4(stage.car.body.matrixWorld);
    aimMirror(rear, stage.car.body);
  };
  follow();
  return { cockpit, rear, follow };
}

const part = (stage: Stage, name: string): THREE.Mesh => stage.scene.getObjectByName(name) as THREE.Mesh;
/** How many lamp glows the next draw would put on screen. */
const glows = (stage: Stage): number =>
  ((part(stage, 'lamps').children[0] as THREE.Mesh).geometry as THREE.InstancedBufferGeometry).instanceCount;

describe('the mirror in bad light', () => {
  it('grades its picture with the same exposure and night vision as the main one', () => {
    const glass = createMirrorGlass(new THREE.Texture());
    expect(glass.uniforms.uExposure).toBe(lens.uExposure);
    expect(glass.uniforms.uNight).toBe(lens.uNight);
    expect(glass.fragmentShader).toContain('* uExposure');
    expect(glass.fragmentShader).toContain('uNight *');
  });

  it('dims the door mirrors with the sky they stand for', () => {
    const stage = fakeStage();
    applyConditions(stage, 'night');
    expect(Math.max(...mirrorTint.toArray())).toBeLessThan(0.15);
    applyConditions(stage, 'dusk');
    expect(mirrorTint.r).toBeLessThan(0.6);
    applyConditions(stage, 'fog');
    expect(Math.max(...mirrorTint.toArray())).toBeLessThanOrEqual(1);
    applyConditions(stage, 'golden');
    expect(mirrorTint.toArray()).toEqual([1, 1, 1]);
  });

  it('hangs the windscreen beyond the dashboard, looking the same size from the seat', () => {
    const stage = fakeStage();
    applyConditions(stage, 'rain');
    const { cockpit } = cameras(stage);
    draw(stage, cockpit);
    const screen = part(stage, 'windscreen rain');
    const eye = cockpit.position;
    // Nearer than this the blades and drops are drawn across the dash and the wheel.
    expect(eye.z - screen.position.z).toBeGreaterThan(1.3);
    const depth = screen.scale.x;
    expect(screen.scale.toArray()).toEqual([depth, depth, depth]);
    // Scaled about the eye: dividing it out gives the place it was drawn for.
    const unscaled = screen.position.clone().sub(eye).divideScalar(depth).add(eye);
    expect(unscaled.x).toBeCloseTo(0, 6);
    expect(unscaled.y).toBeCloseTo(eye.y + 0.02, 6);
    expect(unscaled.z).toBeCloseTo(eye.z - 0.95, 6);
  });

  it('leaves the windscreen and the speed of the car alone', () => {
    const stage = fakeStage();
    applyConditions(stage, 'rain');
    const { cockpit, rear, follow } = cameras(stage);
    const drive = (): void => {
      clock += 100;
      stage.car.root.position.z -= 3;
      stage.car.root.updateMatrixWorld(true);
      follow();
      draw(stage, cockpit);
    };
    draw(stage, cockpit);
    drive();
    const screen = part(stage, 'windscreen rain');
    const speed = (screen.material as THREE.ShaderMaterial).uniforms.uSpeed!;
    const placed = screen.position.clone();
    expect(speed.value).toBeCloseTo(30, 5);

    clock += 2;
    draw(stage, rear);
    expect(screen.position.toArray()).toEqual(placed.toArray());
    expect(speed.value).toBeCloseTo(30, 5);
    clock -= 2;
    drive();
    expect(speed.value).toBeCloseTo(30, 5);
  });

  it('shows other vehicles’ lamps but not the player’s own', () => {
    const stage = fakeStage();
    applyConditions(stage, 'night');
    const { cockpit, rear } = cameras(stage);
    const police = layoutLamps(boxIn(stage.car.body, stage.car.body));
    const behind = new THREE.Matrix4().makeTranslation(0, 0, 20);
    // A bonnet view draws the player's own glows too; the mirror must not.
    const bonnet = cockpit.clone();
    bonnet.position.set(0, 1.5, -1.5);
    drawVehicleLamps(behind, police);
    draw(stage, bonnet);
    expect(glows(stage), 'two vehicles, four lamps each').toBe(8);
    draw(stage, rear);
    expect(glows(stage)).toBe(4);
    const at = ((part(stage, 'lamps').children[0] as THREE.Mesh).geometry as THREE.InstancedBufferGeometry)
      .attributes.aPos as THREE.InstancedBufferAttribute;
    for (let i = 0; i < 4; i++) expect(at.getZ(i), 'a lamp of the car 20 m behind').toBeGreaterThan(15);

    // The next main picture has them all again.
    drawVehicleLamps(behind, police);
    draw(stage, bonnet);
    expect(glows(stage)).toBe(8);
  });

  it('keeps the same lights while the car is hidden from the mirror', () => {
    const stage = fakeStage();
    applyConditions(stage, 'night');
    const spots = (): THREE.SpotLight[] => {
      const found: THREE.SpotLight[] = [];
      stage.scene.traverseVisible((o) => { if (o instanceof THREE.SpotLight) found.push(o); });
      return found;
    };
    expect(spots()).toHaveLength(2);
    stage.car.root.visible = false;
    expect(spots()).toHaveLength(2);
  });

  it('carries the headlamp beams along with the car', () => {
    const stage = fakeStage();
    applyConditions(stage, 'night');
    const { cockpit } = cameras(stage);
    stage.car.root.position.set(40, 2, -900);
    stage.car.root.rotation.y = 0.7;
    stage.car.body.rotation.x = 0.02;
    stage.car.root.updateMatrixWorld(true);
    draw(stage, cockpit);
    const head = layoutLamps(boxIn(stage.car.body, stage.car.body)).heads[0]!;
    const beam = stage.scene.getObjectByProperty('type', 'SpotLight') as THREE.SpotLight;
    const at = beam.getWorldPosition(new THREE.Vector3());
    expect(at.distanceTo(stage.car.body.localToWorld(head.clone()))).toBeLessThan(0.02);
    expect(beam.target.getWorldPosition(new THREE.Vector3()).distanceTo(at)).toBeGreaterThan(20);
  });

  it('takes the beams away again in golden light', () => {
    const stage = fakeStage();
    applyConditions(stage, 'night');
    applyConditions(stage, 'golden');
    expect(stage.scene.getObjectByProperty('type', 'SpotLight')).toBeUndefined();
  });
});

describe('what the mirror leaves out', () => {
  it('hides Points and notInMirror objects added after it was made (damage smoke)', async () => {
    const { createMirror } = await import('../src/camera/mirror');
    const fakeDiv = { className: '', hidden: true, setAttribute() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }), clientLeft: 0, clientTop: 0, clientWidth: 100, clientHeight: 25 };
    const g = globalThis as Record<string, unknown>;
    const saved = { document: g.document, addEventListener: g.addEventListener };
    g.document = { createElement: () => fakeDiv, body: { classList: { toggle() {} } } };
    g.addEventListener ??= () => {};
    try {
      const scene = new THREE.Scene();
      const early = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial());
      scene.add(early);
      const car = { root: new THREE.Group(), body: new THREE.Group() };
      scene.add(car.root);
      const seen: boolean[][] = [];
      const late = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial());
      const flagged = new THREE.Mesh();
      flagged.userData.notInMirror = true;
      const renderer = {
        shadowMap: { autoUpdate: true }, setRenderTarget() {}, getViewport() {}, setViewport() {}, setScissor() {}, setScissorTest() {},
        domElement: { clientHeight: 100 },
        render(s: THREE.Scene) { if (s === scene) seen.push([early.visible, late.visible, flagged.visible]); },
      } as unknown as THREE.WebGLRenderer;
      const mirror = createMirror(renderer, { scene, ocean: { update() {} }, car } as never, { before() {} } as unknown as HTMLElement);
      const group = new THREE.Group().add(late, flagged);
      scene.add(group);
      mirror.aim('cockpit');
      mirror.render(1 / 60, 0);
      expect(seen).toEqual([[false, false, false]]);
      expect([early.visible, late.visible, flagged.visible]).toEqual([true, true, true]);
    } finally {
      g.document = saved.document;
      g.addEventListener = saved.addEventListener;
    }
  });
});
