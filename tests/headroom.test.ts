import { describe, expect, it } from 'vitest';
import { headroom, roomBehind } from '../src/traffic/sim/headroom';
import { drive } from '../src/traffic/sim/driver';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { halfLength, worldX, type Player, type Vehicle } from '../src/traffic/sim/state';
import { specOf } from '../src/traffic/specs';
import { STEP } from '../src/game/simulation';

const camper: Vehicle = { ...createVehicle(1, 1, 500, createRandom(3), [], 5), u: 1.9, bias: 0 };

describe('room for the camera', () => {
  it('asks to rise over a vehicle it would be inside, and not elsewhere', () => {
    expect(headroom([camper], worldX(camper), -camper.s)).toBeGreaterThan(specOf(5).height + 0.5);
    expect(headroom([camper], worldX(camper) - 5, -camper.s)).toBe(0);
    expect(headroom([camper], worldX(camper), -camper.s - 25)).toBe(0);
  });

  it('is left free behind a stopped player, who has traffic wait well back', () => {
    const player: Player = { s: 540, u: 1.9, vs: 0, halfLength: 2.32, halfWidth: 1.02 };
    let car = camper;
    for (let i = 0; i < 20 / STEP; i++) car = drive(car, [car], player, STEP);
    expect(car.v).toBeLessThan(0.5);
    // Rear of the player's car to the nose of the camper.
    expect(player.s - 2.32 - car.s - halfLength(car)).toBeGreaterThan(8);
  });

  it('stops in front of a car queued behind, but not for one passing or in the next lane', () => {
    const queued = { ...camper, v: 0 };
    const x = worldX(queued), nose = -queued.s - halfLength(queued);
    // The player's middle 4 m ahead of its nose, and a camera 7 m further back.
    const share = (car: Vehicle, across = 0) => roomBehind([car], x + across, nose - 4, x + across, nose + 3);
    expect(share(queued) * 7).toBeGreaterThan(2.4);
    expect(share(queued) * 7).toBeLessThan(3.5);
    expect(share({ ...queued, v: 15 })).toBe(1);
    expect(share(queued, 3.5)).toBe(1);
  });
});
