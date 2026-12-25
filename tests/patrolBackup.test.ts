import { describe, expect, it, vi } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { SUPRA } from '../src/car/catalog/supra';
import { spawn } from '../src/car/physics';
import { createTownDriver } from '../src/patrol/town/driver';
import { STEP } from '../src/game/simulation';
import { createBackup, joinAt } from '../src/patrol/backup';
import { clearanceAt } from '../src/patrol/town/ground';
import { createPursuit, rolling } from '../src/patrol/pursuit';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { createTraffic } from '../src/traffic/sim/traffic';

// These exercise the town; without a page the patrol world would be the highway.
vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

const empty = () => createTraffic(() => true, 7, 'off');
const moving = (s: number, u = 1.9) => ({ ...spawn(0), x: u, z: -s, heading: 0, vf: 30 });

describe('patrol backup', () => {
  it('drives into a spun suspect and keeps it pinned', () => {
    // The lead cruiser has PITted the suspect and pulled up to its left; backup is 90 m back.
    const backup = createBackup({ ...rolling(PATROL.spec, 0, 25), x: 4 });
    const traffic = empty();
    const suspect = { ...spawn(90), x: 1.9, heading: 1.4, vf: 0 };
    const cop = { ...spawn(85), x: -6, heading: 0, vf: 0 };
    let struck = 0;
    for (let i = 0; i < 6 / STEP; i++) {
      if (backup.step(cop, suspect, traffic, STEP, true)) struck++;
    }
    expect(backup.pinning).toBe(true);
    expect(struck).toBeGreaterThan(0);
    expect(Math.hypot(backup.car.x - suspect.x, backup.car.z - suspect.z)).toBeLessThan(6);
  });


  it('waits for dispatch, a drawable cruiser and a gap in traffic', () => {
    const traffic = empty();
    const chase = createPursuit(traffic, rolling(SUPRA.spec, 130, 27));
    const cop = moving(100);
    for (let i = 0; i < 4 / STEP; i++) chase.step(cop, PATROL.spec, STEP);
    expect(chase.backup).toBeNull();
    for (let i = 0; i < 2 / STEP; i++) chase.step(cop, PATROL.spec, STEP, false);
    expect(chase.backup).toBeNull();
    const at = joinAt(cop, chase.suspect, [])!;
    const blocker = { ...createVehicle(42, 1, -at.z, createRandom(3), [], 0), u: at.x };
    traffic.place([blocker], true);
    chase.step(cop, PATROL.spec, STEP);
    expect(chase.backup).toBeNull();
    traffic.place([]);
    chase.step(cop, PATROL.spec, STEP);
    expect(chase.backup!.car.z - cop.z).toBeGreaterThan(45);
  });

  it('makes real contact behind the lead unit, then backs off', () => {
    const backup = createBackup(rolling(PATROL.spec, 0, 32));
    const traffic = empty();
    let struck = false;
    let charging = false;
    let closest = Infinity;
    for (let i = 0; i < 5 / STEP; i++) {
      const s = 22 + 30 * STEP * i;
      const leader = moving(s + 12);
      const target = moving(s);
      const hit = backup.step(leader, target, traffic, STEP, true);
      closest = Math.min(closest, backup.car.z - leader.z);
      if (struck && backup.ramming) throw new Error('Did not fall back after the shunt');
      charging ||= backup.ramming;
      if (hit && !struck) {
        expect(charging).toBe(true);
        expect(hit.closing).toBeGreaterThan(4);
        expect(hit.car.vf).toBeGreaterThan(target.vf);
        expect(backup.car.vf).toBeLessThan(hit.car.vf);
        struck = true;
      }
    }
    expect(struck).toBe(true);
    expect(closest).toBeGreaterThan(6);
    expect(backup.car.z - moving(34 + 150).z).toBeGreaterThan(closest);
  });

  it('holds back when the player is between the cars, after a stop and around traffic', () => {
    const traffic = empty();
    const backup = createBackup(rolling(PATROL.spec, 0, 30));
    const leader = moving(22);
    backup.step(leader, moving(40), traffic, STEP, true);
    expect(backup.ramming).toBe(false);
    backup.step(leader, spawn(12), traffic, STEP, true);
    expect(backup.ramming).toBe(false);
    backup.step(leader, moving(12), traffic, STEP, false);
    expect(backup.ramming).toBe(false);
    traffic.place([createVehicle(42, 1, 9, createRandom(3), [], 0)], true);
    backup.step(leader, moving(15), traffic, STEP, true);
    expect(backup.ramming).toBe(false);
  });

  it('stays behind even if the player stops suddenly and reverses', () => {
    const traffic = empty();
    const backup = createBackup(rolling(PATROL.spec, 0, 50));
    let minimum = Infinity;
    for (let i = 0; i < 4 / STEP; i++) {
      const cop = { ...moving(25 - i * STEP * 3), vf: -3 };
      backup.step(cop, moving(80 + i * STEP * 30), traffic, STEP, true);
      minimum = Math.min(minimum, backup.car.z - cop.z);
    }
    expect(minimum).toBeGreaterThanOrEqual(5);
    expect(backup.ramming).toBe(false);
  });
  it('follows the player around successive corners without cutting through the houses', () => {
    let cop = { ...moving(100), vf: 25 };
    const driver = createTownDriver(1, PATROL.spec, 52);
    const traffic = empty();
    const backup = createBackup(joinAt(cop, moving(250), [])!);
    let worst = 0;
    let closest = Infinity;
    let travelled = 0;
    let turned = 0;
    for (let i = 0; i < 100 / STEP; i++) {
      cop = driver.step(cop, moving(-400), [], STEP).car;
      backup.step(cop, moving(-450), traffic, STEP, false);
      const gap = Math.hypot(cop.x - backup.car.x, cop.z - backup.car.z);
      worst = Math.max(worst, gap);
      travelled += Math.abs(backup.car.vf) * STEP;
      turned = Math.max(turned, Math.abs(Math.sin(backup.car.heading)));
      expect(clearanceAt(backup.car.x, backup.car.z)).toBeGreaterThan(0.5);
      closest = Math.min(closest, gap);
    }
    expect(travelled).toBeGreaterThan(1500);
    expect(turned).toBeGreaterThan(0.9);
    expect(worst).toBeLessThan(65);
    expect(closest).toBeGreaterThan(10);
  });

  it('can dispatch behind an eastbound player', () => {
    const cop = { ...moving(0), x: 130, z: 1.9, heading: Math.PI / 2 };
    const unit = joinAt(cop, moving(200), [])!;
    expect(unit.x).toBeLessThan(cop.x - 50);
    expect(unit.z).toBeCloseTo(cop.z);
    expect(unit.heading).toBe(cop.heading);
  });
});
