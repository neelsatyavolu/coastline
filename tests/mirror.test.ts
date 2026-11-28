import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MIRROR, aimMirror, mirrorShown } from '../src/camera/mirror';
import { VIEWS } from '../src/camera/rig';
import { createRateClock } from '../src/core/rateClock';
import type { TrafficAssets } from '../src/traffic/render/assets';
import { createFleet } from '../src/traffic/render/fleet';
import { PART_LOOKS } from '../src/traffic/render/parts';
import type { Vehicle } from '../src/traffic/sim/state';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { VEHICLES } from '../src/traffic/specs';

describe('the rear-view mirror', () => {
  it('shows from the driver’s seat and the bonnet only', () => {
    expect(VIEWS.filter((v) => mirrorShown(v.id)).map((v) => v.id)).toEqual(['cockpit', 'hood']);
  });

  it('is 512 by 128 at 60 Hz', () => {
    expect([MIRROR.width, MIRROR.height, MIRROR.rate]).toEqual([512, 128, 60]);
  });

  /** How many of a second's frames at `hz` redraw the mirror. */
  const redraws = (hz: number, jitter = 0): number => {
    const clock = createRateClock(MIRROR.rate);
    let n = 0;
    for (let i = 0; i < hz * 10; i++) if (clock.due(1 / hz + (i % 2 ? jitter : -jitter))) n++;
    return n / 10;
  };

  it('redraws sixty times a second on faster screens, every frame on slower ones', () => {
    for (const hz of [60, 90, 120, 144]) expect(redraws(hz), `${hz} Hz`).toBeCloseTo(60, -0.5);
    expect(redraws(30)).toBe(30);
    expect(redraws(60, 0.0004)).toBe(60);
    expect(redraws(120, 0.0004)).toBeCloseTo(60, -0.5);
  });

  it('draws at once when it comes into view and holds still while paused', () => {
    const clock = createRateClock(MIRROR.rate);
    expect(clock.due(0)).toBe(true);
    expect(clock.due(0)).toBe(false);
    clock.force();
    expect(clock.due(0)).toBe(true);
  });

  it('looks straight back from inside the car, however it is turned', () => {
    const camera = new THREE.PerspectiveCamera();
    const body = new THREE.Group();
    body.position.set(12, 3, -400);
    body.rotation.y = -Math.PI / 2; // Facing +X.
    aimMirror(camera, body);
    const looking = camera.getWorldDirection(new THREE.Vector3());
    expect(looking.x).toBeLessThan(-0.99);
    expect(camera.position.distanceTo(body.position)).toBeLessThan(2);
    expect(camera.position.y).toBeGreaterThan(body.position.y + 0.8);
    expect(camera.aspect).toBe(4);
    expect(camera.far).toBe(MIRROR.far);
  });
});

describe('traffic behind, seen in the mirror', () => {
  const assets: TrafficAssets = {
    parts: Object.keys(PART_LOOKS),
    plateRows: 1,
    plates: new THREE.Texture(),
    shadow: new THREE.Texture(),
    vehicles: VEHICLES.map((v) => ({
      near: new THREE.BufferGeometry(), glass: new THREE.BufferGeometry(), far: new THREE.BufferGeometry(),
      style: -1, wheels: [], radius: 0.33, length: v.length, width: v.width,
    })),
    wheels: [],
  };
  const at = (s: number): Vehicle => ({ ...createVehicle(1, 1, s, createRandom(3), [], 0), u: 1.9 });
  const camera = (towards: number): THREE.PerspectiveCamera => {
    const c = new THREE.PerspectiveCamera(60, 4, 0.5, MIRROR.far);
    c.position.set(0, 1.2, -1000);
    c.lookAt(0, 1.2, -1000 + towards);
    c.updateMatrixWorld();
    return c;
  };
  const ahead = camera(-10);
  const behind = camera(10);
  /** Instances drawn for one vehicle `metres` behind the camera. */
  const drawn = (metres: number, mirror: THREE.Camera | null): number => {
    const fleet = createFleet(assets, [0.4, 0.5, -0.7]);
    fleet.update([at(1000 - metres)], ahead, 0, 0, 1 / 60, 'auto', mirror);
    return (fleet.group.children as THREE.InstancedMesh[]).reduce((n, mesh) => n + mesh.count, 0);
  };

  it('is drawn only while there is a mirror to see it in', () => {
    expect(drawn(90, null)).toBe(0);
    expect(drawn(90, behind)).toBeGreaterThan(0);
  });

  it('does not appear in the mirror out of nowhere nearby', () => {
    const fleet = createFleet(assets, [0.4, 0.5, -0.7]);
    fleet.update([], ahead, 0, 0, 1 / 60, 'auto', behind);
    expect(fleet.hidden(1000 - 90, 1.9)).toBe(false);
    // Far enough back it is a speck, and new traffic must be able to come from there.
    expect(fleet.hidden(1000 - 260, 1.9)).toBe(true);
    fleet.update([], ahead, 0, 0, 1 / 60, 'auto', null);
    expect(fleet.hidden(1000 - 90, 1.9)).toBe(true);
  });
});
