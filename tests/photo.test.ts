/** Photo mode: the free camera, its limits, the filters, saving, and a frozen world. */
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createGradePass } from '../src/render/grade';
import { FILTERS, cycleFilter, photoUniforms, setFilter } from '../src/photo/filters';
import {
  LENS, MAX_TILT, REACH, applyPose, createPhotoCamera, fovOfLens, lensOfFov, padMove, poseFrom, steer, tilt, turn, zoom,
  type Bounds, type Move,
} from '../src/photo/mode';
import { photoName, savePhoto } from '../src/photo/save';
import { applyConditions } from '../src/world/conditions/apply';
import { wetUniforms } from '../src/world/conditions/wet';
import { fakeStage } from './fakeStage';

const camera = (): THREE.PerspectiveCamera => {
  const view = new THREE.PerspectiveCamera(55, 1.6, 0.08, 16000);
  view.position.set(3, 4, -100);
  view.rotation.set(-0.2, 0.7, 0.05, 'YXZ');
  view.updateProjectionMatrix();
  return view;
};
const still: Move = { forward: 0, right: 0, up: 0, yaw: 0, pitch: 0, roll: 0, zoom: 0 };
const open: Bounds = { focus: [3, 1, -105], ground: () => 0 };

describe('the photo lens', () => {
  it('converts between millimetres and field of view and back', () => {
    expect(fovOfLens(12)).toBeCloseTo(90);
    for (const mm of [LENS.min, 24, 50, LENS.max]) expect(lensOfFov(fovOfLens(mm))).toBeCloseTo(mm);
  });

  it('zooms in steps and stays within its range', () => {
    const pose = poseFrom(camera());
    expect(zoom(pose, -1).fov).toBeLessThan(pose.fov);
    expect(zoom(pose, 1).fov).toBeGreaterThan(pose.fov);
    expect(lensOfFov(zoom(pose, -100).fov)).toBeCloseTo(LENS.max);
    expect(lensOfFov(zoom(pose, 100).fov)).toBeCloseTo(LENS.min);
  });
});

describe('the free camera', () => {
  it('starts exactly where the game’s camera is, tilt included', () => {
    const from = camera();
    const to = new THREE.PerspectiveCamera();
    applyPose(to, poseFrom(from));
    expect(to.position.distanceTo(from.position)).toBeLessThan(1e-9);
    expect(to.quaternion.angleTo(from.quaternion)).toBeLessThan(1e-6);
    expect(to.fov).toBeCloseTo(from.fov);
  });

  it('flies where it faces, level with the ground whatever its pitch', () => {
    const pose = turn(poseFrom(camera()), 0, -0.4);
    const next = steer(pose, { ...still, forward: 1 }, 0.5, open);
    const moved = new THREE.Vector3(...next.position).sub(new THREE.Vector3(...pose.position));
    expect(moved.y).toBeCloseTo(0);
    expect(moved.length()).toBeGreaterThan(1);
    expect(moved.normalize().x).toBeCloseTo(-Math.sin(pose.yaw));
    expect(moved.z).toBeCloseTo(-Math.cos(pose.yaw));
  });

  it('strafes, rises and sinks', () => {
    const pose = { ...poseFrom(camera()), yaw: 0 };
    expect(steer(pose, { ...still, right: 1 }, 0.1, open).position[0]).toBeGreaterThan(pose.position[0]);
    expect(steer(pose, { ...still, up: 1 }, 0.1, open).position[1]).toBeGreaterThan(pose.position[1]);
    expect(steer(pose, { ...still, up: -1 }, 0.1, open).position[1]).toBeLessThan(pose.position[1]);
  });

  it('stays above the ground and within reach of the car', () => {
    const pose = poseFrom(camera());
    const low = steer(pose, { ...still, up: -1 }, 100, { ...open, ground: () => 2 });
    expect(low.position[1]).toBeGreaterThan(2);
    const far = steer(pose, { ...still, forward: -1 }, 100, open);
    expect(new THREE.Vector3(...far.position).distanceTo(new THREE.Vector3(...open.focus))).toBeLessThanOrEqual(REACH + 1e-6);
  });

  it('is not shoved about while nothing is held, even if it starts below the limit', () => {
    const pose = poseFrom(camera());
    expect(steer(pose, still, 0.1, { ...open, ground: () => 50 })).toEqual(pose);
  });

  it('turns and tilts within limits, leaving the old pose alone', () => {
    const pose = poseFrom(camera());
    expect(turn(pose, 0.3, 0).yaw).toBeCloseTo(pose.yaw + 0.3);
    expect(turn(pose, 0, 9).pitch).toBeLessThan(Math.PI / 2);
    expect(turn(pose, 0, -9).pitch).toBeGreaterThan(-Math.PI / 2);
    expect(tilt(pose, 9).roll).toBeCloseTo(MAX_TILT);
    expect(tilt(pose, -9).roll).toBeCloseTo(-MAX_TILT);
    expect(pose.yaw).toBeCloseTo(0.7);
  });

  it('puts the camera and the colours back exactly on leaving', () => {
    const view = camera();
    view.up.set(0.1, 1, 0).normalize();
    const before = { position: view.position.clone(), quaternion: view.quaternion.clone(), up: view.up.clone(), fov: view.fov };
    const photo = createPhotoCamera();
    photo.enter(view);
    expect(photo.active).toBe(true);
    photo.set(zoom(tilt(turn(photo.pose, 1, 0.3), 0.4), -4));
    photo.set(steer(photo.pose, { ...still, forward: 1 }, 1, open));
    setFilter('mono');
    applyPose(view, photo.pose);
    expect(view.position.distanceTo(before.position)).toBeGreaterThan(1);
    photo.leave(view);
    expect(photo.active).toBe(false);
    expect(view.position.equals(before.position)).toBe(true);
    expect(view.quaternion.equals(before.quaternion)).toBe(true);
    expect(view.up.equals(before.up)).toBe(true);
    expect(view.fov).toBe(before.fov);
    expect(photoUniforms.uPhotoSaturation.value).toBe(1);
  });

  it('knows how far it has moved from where it started', () => {
    const photo = createPhotoCamera();
    photo.enter(camera());
    expect(photo.travelled()).toBe(0);
    photo.set(steer(photo.pose, { ...still, up: 1 }, 1, open));
    expect(photo.travelled()).toBeGreaterThan(1);
  });
});

describe('the photo gamepad', () => {
  const pad = (axes: number[], held: Record<number, number> = {}) => ({
    connected: true, mapping: 'standard', axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (held[i] ?? 0) > 0.5, value: held[i] ?? 0 })),
  });

  it('moves with the left stick, looks with the right, rises on the triggers and tilts on the bumpers', () => {
    expect(padMove(pad([0, -1, 0, 0])).forward).toBe(1);
    expect(padMove(pad([1, 0, 0, 0])).right).toBe(1);
    expect(padMove(pad([0, 0, 1, 0])).yaw).toBe(-1);
    expect(padMove(pad([0, 0, 0, 1])).pitch).toBe(-1);
    expect(padMove(pad([0, 0, 0, 0], { 7: 1 })).up).toBe(1);
    expect(padMove(pad([0, 0, 0, 0], { 6: 1 })).up).toBe(-1);
    expect(padMove(pad([0, 0, 0, 0], { 5: 1 })).roll).toBe(-1);
    expect(padMove(pad([0, 0, 0, 0], { 12: 1 })).zoom).toBe(-1);
    expect(padMove(pad([0.05, -0.05, 0.05, 0.05]))).toEqual(still);
    expect(padMove(null)).toEqual(still);
  });
});

describe('the filters', () => {
  it('start with the picture as seen, which changes nothing', () => {
    expect(FILTERS[0]!.look).toEqual({ saturation: 1, punch: 0, lift: 0, tint: [1, 1, 1], vignette: 0 });
    expect(new Set(FILTERS.map((f) => f.id)).size).toBe(FILTERS.length);
    expect(FILTERS.length).toBeGreaterThanOrEqual(4);
  });

  it('drive the grading pass, so they are in the saved picture', () => {
    const grade = createGradePass();
    setFilter('mono');
    expect(grade.uniforms.uPhotoSaturation!.value).toBe(0);
    expect(grade.fragmentShader).toContain('photoLook(colour');
    setFilter('natural');
    expect(grade.uniforms.uPhotoSaturation!.value).toBe(1);
  });

  it('cycle in both directions', () => {
    expect(cycleFilter('natural', 1)).toBe(FILTERS[1]!.id);
    expect(cycleFilter('natural', -1)).toBe(FILTERS.at(-1)!.id);
  });
});

describe('saving a photo', () => {
  it('names the file by date and time', () => {
    expect(photoName(new Date(2026, 10, 28, 6, 5, 9))).toBe('coastline-2026-11-28-060509.png');
  });

  it('asks the canvas for a PNG at once and downloads it', async () => {
    const blob = new Blob(['x'], { type: 'image/png' });
    const toBlob = vi.fn((done: (b: Blob | null) => void, _type?: string) => done(blob));
    const download = vi.fn();
    const saved = savePhoto({ toBlob }, 'a.png', download);
    // The drawing buffer is only readable in the task that drew it.
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png');
    await expect(saved).resolves.toBe('a.png');
    expect(download).toHaveBeenCalledWith(blob, 'a.png');
  });

  it('says so when the browser gives no picture', async () => {
    await expect(savePhoto({ toBlob: (done) => done(null) }, 'a.png', vi.fn())).rejects.toThrow(/picture/);
  });
});

describe('a frozen world', () => {
  it('holds the rain and the wet road still, then carries on', () => {
    // The sky's image-based light needs a GPU.
    vi.spyOn(THREE.PMREMGenerator.prototype, 'fromEquirectangular')
      .mockReturnValue(new THREE.WebGLRenderTarget(1, 1) as never);
    vi.spyOn(THREE.PMREMGenerator.prototype, 'dispose').mockImplementation(() => {});
    const stage = fakeStage();
    applyConditions(stage, 'rain');
    const view = camera();
    const draw = (): void => {
      stage.scene.onBeforeRender(
        { domElement: { height: 900 } } as never, stage.scene, view, null as never, null as never, null as never,
      );
    };
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const run = (): void => { for (let i = 0; i < 3; i++) { now += 50; draw(); } };
    run();
    const running = wetUniforms.uWetTime.value;
    expect(running).toBeGreaterThan(0);
    stage.scene.userData.frozen = true;
    run();
    expect(wetUniforms.uWetTime.value).toBe(running);
    stage.scene.userData.frozen = false;
    run();
    expect(wetUniforms.uWetTime.value).toBeGreaterThan(running);
    // No jump for the time spent frozen.
    expect(wetUniforms.uWetTime.value - running).toBeLessThan(0.2);
    clock.mockRestore();
  });
});
