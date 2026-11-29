import { describe, expect, it } from 'vitest';
import { allow, freeSlot, newBudget, parseClient, parseServer, SEATS, validRoom, type Pose } from '../src/net/protocol';
import { poseOf } from './netPose';

const pose: Pose = poseOf({ x: 2, z: -40, heading: 0.1, vf: 30 });

describe('multiplayer messages', () => {
  it('reads a pose, a hello and a hit', () => {
    expect(parseClient(JSON.stringify({ t: 'pose', pose, rtt: 40 }))).toEqual({ t: 'pose', pose, rtt: 40 });
    expect(parseClient('{"t":"hello","car":"gt3","paint":2}')).toEqual({ t: 'hello', car: 'gt3', paint: 2 });
    expect(parseClient('{"t":"hit","to":2,"dvx":1,"dvz":-2,"dyaw":0.5,"closing":8}'))
      .toEqual({ t: 'hit', to: 2, dvx: 1, dvz: -2, dyaw: 0.5, closing: 8 });
    expect(parseClient('{"t":"wreck","by":3}')).toEqual({ t: 'wreck', by: 3 });
  });

  it('drops anything malformed, oversized or out of range', () => {
    for (const bad of [
      'nonsense', 'null', '[]', '{"t":"other"}', '{"t":"hello","car":"<b>","paint":0}',
      JSON.stringify({ t: 'pose', pose: { ...pose, x: 'a' }, rtt: 0 }),
      JSON.stringify({ t: 'pose', pose: { ...pose, vf: 1e9 }, rtt: 0 }),
      JSON.stringify({ t: 'hello', car: 'gt3', paint: 0, pad: 'x'.repeat(3000) }),
      '{"t":"hit","to":9,"dvx":0,"dvz":0,"dyaw":0,"closing":1}',
      '{"t":"wreck","by":7}',
      JSON.stringify({ t: 'pose', pose: { ...pose, health: 500 }, rtt: 0 }),
    ]) expect(parseClient(bad), bad.slice(0, 60)).toBeNull();
  });

  it('keeps only the fields it knows', () => {
    expect(parseClient('{"t":"hello","car":"gt3","paint":0,"from":3,"extra":1}'))
      .toEqual({ t: 'hello', car: 'gt3', paint: 0 });
  });

  it('reads what the relay sends, with who it is from', () => {
    expect(parseServer('{"t":"welcome","you":2,"peers":[{"slot":1,"hello":{"t":"hello","car":"gt3","paint":0}}]}'))
      .toEqual({ t: 'welcome', you: 2, peers: [{ slot: 1, hello: { t: 'hello', car: 'gt3', paint: 0 } }] });
    expect(parseServer('{"t":"leave","from":2}')).toEqual({ t: 'leave', from: 2 });
    expect(parseServer(JSON.stringify({ t: 'pose', from: 1, pose, rtt: 12 })))
      .toEqual({ t: 'pose', from: 1, pose, rtt: 12 });
    expect(parseServer('{"t":"leave","from":0}')).toBeNull();
  });

  it('seats four and no more', () => {
    expect(SEATS).toBe(4);
    expect(freeSlot([])).toBe(1);
    expect(freeSlot([1, 3])).toBe(2);
    expect(freeSlot([1, 2, 3, 4])).toBeNull();
  });

  it('accepts only its own room names', () => {
    expect(validRoom('k3j9q2mx')).toBe(true);
    for (const bad of ['', 'ab', 'UPPER123', '../etc', 'a'.repeat(40), null]) expect(validRoom(bad)).toBe(false);
  });

  it('limits how fast one player may send', () => {
    let budget = newBudget(0);
    let passed = 0;
    for (let i = 0; i < 500; i++) {
      const next = allow(budget, 0);
      budget = next.budget;
      passed += Number(next.ok);
    }
    expect(passed).toBe(60);
    expect(allow(budget, 1000).ok).toBe(true);
  });
});
