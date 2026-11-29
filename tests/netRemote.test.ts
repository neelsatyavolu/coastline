import { describe, expect, it } from 'vitest';
import { randomStream } from '../src/core/noise';
import { createRemote, GHOST_AFTER, GONE_AFTER } from '../src/net/remote';
import type { Pose } from '../src/net/protocol';
import { poseOf } from './netPose';

/** Heading 0 drives towards -z; `at` is the sender's clock in milliseconds. */
const pose = (at: number, more: Partial<Pose> = {}): Pose => poseOf({ at, vf: 30, ...more });

describe('a friend\'s car', () => {
  it('is nowhere until its first pose', () => {
    const remote = createRemote();
    expect(remote.at(0)).toBeNull();
    expect(remote.visible(0)).toBe(false);
  });

  it('is carried forward by its speed, including the delay on the way', () => {
    const remote = createRemote();
    remote.push(pose(1000), 5, 0.1);
    expect(remote.at(5)!.z).toBeCloseTo(-3, 1);
    expect(remote.at(5.1)!.z).toBeCloseTo(-6, 1);
    // Asking twice moves nothing: position depends on the time alone.
    expect(remote.at(5.1)!.z).toBeCloseTo(-6, 1);
  });

  it('moves smoothly over a link whose delay jumps about', () => {
    const random = randomStream(7);
    const truth = (t: number): number => 40 * t + 2 * t * t;
    const remote = createRemote();
    const queue: { due: number; pose: Pose }[] = [];
    let send = 0;
    let before: number | null = null;
    let worst = 0;
    let behind = 0;
    for (let t = 0; t < 8; t += 0.01) {
      if (t >= send) {
        const due = Math.max(queue.at(-1)?.due ?? 0, t + 0.06 + random() * 0.05);
        queue.push({ due, pose: pose(t * 1000, { z: -truth(t), vf: 40 + 4 * t }) });
        send += 1 / 30;
      }
      while (queue[0] && queue[0].due <= t) remote.push(queue.shift()!.pose, t, 0.06);
      const now = remote.at(t);
      if (!now) continue;
      if (before !== null && t > 2) {
        worst = Math.max(worst, Math.abs(-now.z - before - (40 + 4 * t) * 0.01));
        behind = Math.max(behind, Math.abs(-now.z - truth(t)));
      }
      before = -now.z;
    }
    // A frame's travel is about 0.6 m; the old drawing was out by up to that much.
    expect(worst).toBeLessThan(0.08);
    expect(behind).toBeLessThan(1.5);
  });

  it('eases a small correction in, and jumps to a far-off pose', () => {
    const remote = createRemote();
    remote.push(pose(0, { vf: 0 }), 0, 0);
    remote.push(pose(50, { vf: 0, x: 1 }), 0.05, 0);
    expect(remote.at(0.05)!.x).toBeLessThan(0.1);
    expect(remote.at(0.6)!.x).toBeCloseTo(1, 1);
    remote.push(pose(700, { vf: 0, z: -500 }), 0.7, 0);
    expect(remote.at(0.7)!.z).toBeCloseTo(-500, 1);
  });

  it('stops being solid when silent, then disappears, and comes back', () => {
    const remote = createRemote();
    remote.push(pose(0), 0, 0);
    expect(remote.solid(0)).toBe(true);
    expect(remote.solid(GHOST_AFTER + 0.1)).toBe(false);
    expect(remote.visible(GHOST_AFTER + 0.1)).toBe(true);
    expect(remote.at(5)!.z).toBeGreaterThan(-12);
    expect(remote.visible(GONE_AFTER + 0.1)).toBe(false);
    remote.push(pose(20_000), 20, 0);
    expect(remote.solid(20)).toBe(true);
  });

  it('is not solid while its driver says so', () => {
    const remote = createRemote();
    remote.push(pose(0, { solid: false }), 0, 0);
    expect(remote.solid(0)).toBe(false);
  });

  it('takes a knock at once, and keeps it until its driver has felt it', () => {
    const remote = createRemote();
    remote.push(pose(0, { vf: 0 }), 0, 0.05);
    remote.knock({ x: 0.5, z: 0, vf: 0, vr: 4, yawRate: 0 }, 0.1);
    expect(remote.at(0.1)!.x).toBeCloseTo(0.5, 5);
    // Sent before the driver could have heard of the hit.
    remote.push(pose(90, { vf: 0 }), 0.14, 0.05);
    expect(remote.at(0.2)!.x).toBeCloseTo(0.9, 1);
    // Sent after: believed again.
    remote.push(pose(400, { vf: 0, x: 2 }), 0.45, 0.05);
    expect(remote.at(1)!.x).toBeCloseTo(2, 1);
  });
});
