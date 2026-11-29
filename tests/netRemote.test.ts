import { describe, expect, it } from 'vitest';
import { createRemote, GHOST_AFTER, GONE_AFTER } from '../src/net/remote';
import type { Pose } from '../src/net/protocol';

/** Heading 0 drives towards -z. */
const pose = (more: Partial<Pose> = {}): Pose => ({
  x: 0, z: 0, heading: 0, vf: 30, vr: 0, yawRate: 0, steer: 0, brake: 0, spin: 0, gear: 3, rpm: 5000, solid: true, driven: true, ...more,
});

const run = (remote: ReturnType<typeof createRemote>, seconds: number): void => {
  for (let t = 0; t < seconds - 1e-9; t += 1 / 120) remote.step(1 / 120);
};

describe('a friend\'s car', () => {
  it('is nowhere until its first pose', () => {
    const remote = createRemote();
    expect(remote.pose).toBeNull();
    expect(remote.visible).toBe(false);
  });

  it('is carried forward by its speed, including the delay on the way', () => {
    const remote = createRemote();
    remote.push(pose(), 0.1);
    expect(remote.pose!.z).toBeCloseTo(-3, 1);
    run(remote, 0.1);
    expect(remote.pose!.z).toBeCloseTo(-6, 1);
  });

  it('eases a small correction in rather than jumping', () => {
    const remote = createRemote();
    remote.push(pose({ vf: 0 }), 0);
    remote.push(pose({ vf: 0, x: 1 }), 0);
    expect(remote.pose!.x).toBeLessThan(0.1);
    run(remote, 0.5);
    expect(remote.pose!.x).toBeCloseTo(1, 1);
  });

  it('jumps straight to a far-off pose', () => {
    const remote = createRemote();
    remote.push(pose({ vf: 0 }), 0);
    remote.push(pose({ vf: 0, z: -500 }), 0);
    expect(remote.pose!.z).toBeCloseTo(-500, 1);
  });

  it('stops being solid when silent, then disappears, and comes back', () => {
    const remote = createRemote();
    remote.push(pose(), 0);
    expect(remote.solid).toBe(true);
    run(remote, GHOST_AFTER + 0.1);
    expect(remote.solid).toBe(false);
    expect(remote.visible).toBe(true);
    const stopped = remote.pose!.z;
    expect(stopped).toBeGreaterThan(-30 * 0.4);
    run(remote, GONE_AFTER);
    expect(remote.visible).toBe(false);
    remote.push(pose(), 0);
    expect(remote.solid).toBe(true);
  });

  it('is not solid while its driver says so', () => {
    const remote = createRemote();
    remote.push(pose({ solid: false }), 0);
    expect(remote.solid).toBe(false);
  });

  it('takes a knock at once', () => {
    const remote = createRemote();
    remote.push(pose({ vf: 0 }), 0);
    remote.knock({ x: 0.5, z: 0, vf: 0, vr: 4, yawRate: 1 });
    expect(remote.pose!.x).toBeCloseTo(0.5, 5);
    run(remote, 0.1);
    expect(remote.pose!.x).toBeGreaterThan(0.8);
  });
});
