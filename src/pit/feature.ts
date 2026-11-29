/**
 * PIT assist: marks the rear quarter of a car you are lined up on, and when V
 * is pressed steers into it. The spin itself happens where cars collide, with
 * or without the assist.
 */
import * as THREE from 'three';
import { carById } from '../car/catalog';
import type { Controls } from '../car/physics';
import type { Feature, FeatureFactory, FrameContext } from '../game/feature';
import { element } from '../ui/hud';
import { roadY } from '../world/road';
import { findPolice } from '../police/feature';
import { ASSIST_TIME, assistControls, offerPit, setAssisted, type PitOffer, type PitTarget } from '../car/pit';
import './marker.css';

/** The steering the assist holds: whose rear quarter, and for how much longer. */
interface Run extends PitOffer { readonly left: number }

/** Braking, or steering this far away from the target, takes the wheel back. */
const AWAY = 0.5;

export const cancels = (controls: Controls, side: 1 | -1): boolean => controls.brake > 0 || controls.steer * side >= AWAY;

export const createPitFeature: FeatureFactory = async ({ features = [] }) => {
  const police = findPolice(features);
  const marker = document.createElement('div');
  marker.className = 'pit-marker';
  marker.hidden = true;
  element('hud').append(marker);
  const point = new THREE.Vector3();
  let targets: readonly PitTarget[] = [];
  let offer: PitOffer | null = null;
  let run: Run | null = null;
  const steerInto = (next: Run | null): void => {
    run = next;
    setAssisted(next);
  };

  const mark = (frame: FrameContext): void => {
    const shown = run ?? offer;
    const target = shown && targets.find((t) => t.id === shown.id);
    if (!shown || !target || frame.selfDriving) {
      marker.hidden = true;
      return;
    }
    const sin = Math.sin(target.heading);
    const cos = Math.cos(target.heading);
    const along = -target.halfLength * 0.6;
    const across = shown.side * target.halfWidth;
    point.set(
      target.x + sin * along + cos * across, roadY(-target.z) + 0.8,
      target.z - cos * along + sin * across + frame.originS,
    ).project(frame.camera);
    marker.hidden = point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1;
    if (marker.hidden) return;
    marker.style.transform = `translate(${((point.x + 1) / 2 * innerWidth).toFixed(1)}px, ${((1 - point.y) / 2 * innerHeight).toFixed(1)}px)`;
    const text = run ? 'PIT' : 'V: PIT';
    if (marker.textContent !== text) marker.textContent = text;
    marker.classList.toggle('going', run !== null);
  };

  const feature: Feature = {
    update(frame) {
      targets = features.flatMap((f) => f.spinnable?.() ?? []);
      // Pulled over, or the car driving itself: there is no PIT to be had.
      const off = frame.selfDriving || police?.pursuit.state === 'busted';
      if (off || frame.happened.some((e) => e.type === 'pit' && e.id === run?.id)) steerInto(null);
      // Nothing is offered on a still frame, so V pressed while paused starts nothing.
      offer = off || frame.dt === 0 ? null : offerPit(carById(frame.carId).spec, frame.car, targets);
      mark(frame);
    },
    pit() {
      if (offer) steerInto({ ...offer, left: ASSIST_TIME });
    },
    steer(car, controls, spec, dt) {
      // Kept moving between frames, as the cars themselves are.
      targets = targets.map((t) => ({ ...t, x: t.x + t.vx * dt, z: t.z + t.vz * dt }));
      if (!run) return controls;
      const target = targets.find((t) => t.id === run!.id);
      if (!target || run.left <= 0 || cancels(controls, run.side)) {
        steerInto(null);
        return controls;
      }
      run = { ...run, left: run.left - dt };
      return { ...assistControls(spec, car, target, run.side), shiftUp: controls.shiftUp, shiftDown: controls.shiftDown };
    },
    reset() {
      steerInto(null);
      offer = null;
      marker.hidden = true;
    },
  };
  return feature;
};
