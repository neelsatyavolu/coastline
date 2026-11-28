import { describe, expect, it } from 'vitest';
import { wheelCameraOffset, WHEEL_CAMERA } from '../src/camera/wheelMount';
import { contactShadowAlpha } from '../src/car/contactShadow';
import { GT3 } from '../src/car/catalog/gt3';
import { contactOffset } from '../src/car/sparks';
import { staysMuted } from '../src/core/settings';
import { barrierSea } from '../src/world/lanes';
import { BARRIER_LAND, BARRIER_SEA, LANE_CENTRE, lateralX, roadHeading, toRoadCoords } from '../src/world/road';

const WHEELS = [
  { x: -0.86, z: -1.4 }, { x: 0.86, z: -1.4 }, { x: -0.865, z: 1.23 }, { x: 0.865, z: 1.23 },
];

describe('contact shadow', () => {
  const at = (x: number, z: number): number => contactShadowAlpha(x, z, WHEELS);

  it('is darkest under the tyres and still dark under the belly', () => {
    for (const wheel of WHEELS) expect(at(wheel.x, wheel.z)).toBeGreaterThan(0.9);
    expect(at(0, 0)).toBeGreaterThan(0.7);
  });

  it('reaches past the sills, splitter and diffuser, then fades out', () => {
    expect(at(1.05, 0)).toBeGreaterThan(0.2);
    expect(at(0, -2.3)).toBeGreaterThan(0.2);
    expect(at(0, 2.3)).toBeGreaterThan(0.2);
    expect(at(1.5, 0)).toBeLessThan(0.02);
    expect(at(0, 2.9)).toBeLessThan(0.02);
  });
});

describe('wheel camera', () => {
  const s = 5150;
  const eyeU = (carU: number, offset: number): number =>
    toRoadCoords(lateralX(s, carU) + offset, -s).u;

  it('keeps its usual place on the sea side when there is room', () => {
    expect(wheelCameraOffset(1, BARRIER_SEA - LANE_CENTRE, BARRIER_LAND - LANE_CENTRE)).toEqual({ side: 1, x: WHEEL_CAMERA.x });
  });

  it('slides in, then swaps sides, rather than passing through the rail', () => {
    for (let carU = LANE_CENTRE; carU <= BARRIER_SEA - 1; carU += 0.05) {
      const { side, x } = wheelCameraOffset(1, BARRIER_SEA - carU, BARRIER_LAND - carU);
      expect(eyeU(carU, side * x)).toBeLessThan(BARRIER_SEA - 0.15);
      expect(x).toBeGreaterThanOrEqual(WHEEL_CAMERA.closest);
    }
    expect(wheelCameraOffset(1, 1.05, -12).side).toBe(-1);
  });

  it('does not flicker between sides at the threshold', () => {
    const room = WHEEL_CAMERA.closest + WHEEL_CAMERA.clearance + 0.05;
    expect(wheelCameraOffset(1, room, -12).side).toBe(1);
    expect(wheelCameraOffset(-1, room, -12).side).toBe(-1);
    expect(wheelCameraOffset(-1, 3, -10).side).toBe(1);
  });
});

describe('mute', () => {
  it('survives a change to any other setting', () => {
    expect(staysMuted(true, 0.8, 0.8)).toBe(true);
  });

  it('ends when the player moves the sound slider', () => {
    expect(staysMuted(true, 0.8, 0.5)).toBe(false);
    expect(staysMuted(false, 0.8, 0.8)).toBe(false);
  });
});

describe('spark contact point', () => {
  const s = 5150;
  const car = (u: number, vf: number) => ({ x: lateralX(s, u), z: -s, heading: roadHeading(s), vf });

  it('is on the flank that meets a barrier', () => {
    const sea = contactOffset(GT3.spec, car(barrierSea(s) - 1, 30), 30);
    expect(sea.x * Math.cos(roadHeading(s)) + sea.z * Math.sin(roadHeading(s))).toBeGreaterThan(0.9);
  });

  it('is on the nose after running into something, the tail after being shoved', () => {
    const forward = (o: { x: number; z: number }): number =>
      o.x * Math.sin(roadHeading(s)) - o.z * Math.cos(roadHeading(s));
    expect(forward(contactOffset(GT3.spec, car(LANE_CENTRE, 20), 30))).toBeGreaterThan(2);
    expect(forward(contactOffset(GT3.spec, car(LANE_CENTRE, 12), 8))).toBeLessThan(-2);
  });
});
