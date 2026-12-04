/** What damage looks like: the bodywork, smoke from badly hit sides and a cracked windscreen. */
import * as THREE from 'three';
import type { CarModel } from '../carModel';
import type { CarEntry } from '../catalog/types';
import type { CarState } from '../physics';
import { createBodywork } from './bodywork';
import { createCrack } from './crack';
import type { Damage, Side } from './state';
import { createSmoke } from './smoke';

/** A side smokes once it is damaged beyond this. */
export const SMOKE_OVER = 0.6;
/** Front damage at which the windscreen first cracks, and at which it is at its worst. */
const CRACK_FROM = 0.35;
const CRACK_WORST = 0.85;

export interface SmokeSource {
  readonly side: Side;
  /** 0 just past the threshold, 1 wrecked. */
  readonly heat: number;
}

export const smokeFrom = (damage: Damage): readonly SmokeSource[] =>
  (['front', 'rear', 'left', 'right'] as const)
    .filter((side) => damage[side] > SMOKE_OVER)
    .map((side) => ({ side, heat: (damage[side] - SMOKE_OVER) / (1 - SMOKE_OVER) }));

/** 0 for a whole windscreen, up to 1. */
export const crackLevel = ({ front }: Damage): number =>
  front < CRACK_FROM ? 0 : Math.min(1, 0.35 + (0.65 * (front - CRACK_FROM)) / (CRACK_WORST - CRACK_FROM));

export interface WearFrame {
  readonly damage: Damage;
  readonly car: CarState;
  readonly originS: number;
  /** Seconds since the last frame; 0 while paused. */
  readonly dt: number;
  /** The player is looking from the driver's seat. */
  readonly cockpit: boolean;
  /** Height in pixels of the target the scene is drawn into. */
  readonly renderHeight: number;
}

export interface Wear {
  /** The smoke; add it to the scene. */
  readonly group: THREE.Object3D;
  /** Call after the car model has been placed for this frame. */
  update(frame: WearFrame): void;
  /** Takes the smoke out of the scene and frees what the car model does not own. */
  dispose(): void;
}

/** Call once for a car model, before its shaders are compiled. */
export function createWear(car: CarModel, entry: CarEntry): Wear {
  const bodywork = createBodywork(car, entry);
  const smoke = createSmoke(car, entry.spec);
  const crack = createCrack(car, entry.look);
  return {
    group: smoke.group,
    update({ damage, car: state, originS, dt, cockpit, renderHeight }) {
      bodywork.update(damage);
      smoke.update(smokeFrom(damage), { car: state, originS, dt, cockpit, renderHeight });
      crack.update(cockpit && !entry.look.openCockpit ? crackLevel(damage) : 0);
    },
    dispose() {
      smoke.group.removeFromParent();
      smoke.group.geometry.dispose();
      (smoke.group.material as THREE.Material).dispose();
      crack.dispose();
    },
  };
}
