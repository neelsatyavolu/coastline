/** Draws another player's car: the same model as in the garage, with a name over it. */
import * as THREE from 'three';
import { createCarModel } from '../car/carModel';
import { createWear } from '../car/damage/visuals';
import type { CarEntry } from '../car/catalog/types';
import { spawn, speedOf, type CarState } from '../car/physics';
import type { Loader } from '../core/assets';
import { speedIn } from '../ui/hud';
import { sunVisibility, type SunDirection } from '../world/sunShadow';
import { FULL } from './health';
import type { Pose } from './protocol';
import { healthColour } from './room';

/** Further than this along the road a car is not drawn, metres. */
const SEEN = 700;
const TAG_HEIGHT = 1.9;
/** Size of the tag in the world, and how it grows with distance to stay readable. */
const TAG_SIZE = 0.35;
const TAG_PER_METRE = 0.018;
const TAG_ASPECT = 4;

/** The state the car model draws from, filled out from what was sent. */
export function stateOf(pose: Pose): CarState {
  const base = spawn(0);
  return {
    ...base,
    x: pose.x, z: pose.z, heading: pose.heading, vf: pose.vf, vr: pose.vr, yawRate: pose.yawRate,
    steerAngle: pose.steer, brake: pose.brake, wheelSpin: pose.spin,
    drivetrain: { ...base.drivetrain, gear: pose.gear, rpm: pose.rpm },
  };
}

interface Tag { readonly sprite: THREE.Sprite; show(health: number): void }

/** The name over a car, with a bar of its health under it. */
function tag(name: string, colour: string): Tag {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256 / TAG_ASPECT;
  const pen = canvas.getContext('2d');
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  let drawn = -1;
  const show = (health: number): void => {
    const next = Math.ceil(health / 4) * 4;
    if (!pen || next === drawn) return;
    drawn = next;
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.fillStyle = 'rgb(7 19 24 / 80%)';
    pen.beginPath();
    pen.roundRect(2, 2, canvas.width - 4, canvas.height - 4, 12);
    pen.fill();
    pen.fillStyle = colour;
    pen.fillRect(14, 14, 10, canvas.height - 28);
    pen.fillStyle = '#f1f4f0';
    pen.font = "600 38px 'Barlow Semi Condensed', sans-serif";
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(name, canvas.width / 2 + 8, canvas.height / 2 - 4);
    pen.fillStyle = 'rgb(241 244 240 / 28%)';
    pen.fillRect(36, canvas.height - 14, canvas.width - 52, 6);
    pen.fillStyle = healthColour(next);
    pen.fillRect(36, canvas.height - 14, ((canvas.width - 52) * next) / FULL, 6);
    map.needsUpdate = true;
  };
  show(FULL);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map, toneMapped: false, fog: false, transparent: true, depthWrite: false,
  }));
  return { sprite, show };
}

export interface FriendCar {
  readonly group: THREE.Group;
  /** Compiled and ready to show. */
  update(pose: Pose | null, view: {
    originS: number; carS: number; dt: number; camera: THREE.Camera; units: 'mph' | 'kmh'; photo: boolean;
    renderHeight: number;
  }): void;
  dispose(): void;
}

export async function createFriendCar(
  options: {
    loader: Loader; renderer: THREE.WebGLRenderer; camera: THREE.Camera; scene: THREE.Scene; sun: SunDirection;
    entry: CarEntry; paint: number; name: string; colour: string;
  },
): Promise<FriendCar> {
  const { loader, renderer, camera, scene, sun, entry, name, colour } = options;
  const paint = (entry.look.paints[options.paint] ?? entry.look.paints[0])?.colour;
  const model = await createCarModel(loader, entry, paint);
  model.prepareFar();
  // The damage shaders patch the model's materials, so its wear is made first.
  const wear = createWear(model, entry);
  // Compiled before it is shown, so a friend arriving does not stall the frame.
  await renderer.compileAsync(model.root, camera, scene);
  const label = tag(name, colour);
  const group = new THREE.Group();
  group.name = 'friend';
  group.add(model.root, wear.group, label.sprite);
  group.visible = false;
  const eye = new THREE.Vector3();
  let sunlit = 1;
  let frame = 0;

  return {
    group,
    update(pose, { originS, carS, dt, camera: viewer, units, photo, renderHeight }) {
      group.visible = pose !== null && Math.abs(-pose.z - carS) < SEEN;
      if (!pose || !group.visible) return;
      const state = stateOf(pose);
      if (frame++ % 8 === 0) sunlit = sunVisibility(pose.x, model.root.position.y + 0.8, pose.z, sun);
      const speed = speedOf(state);
      if (viewer instanceof THREE.PerspectiveCamera) model.seenBy(viewer);
      model.update(state, originS, dt, {
        sunVisibility: sunlit, offroad: 0,
        readout: {
          speed: speedIn(units, speed), unit: units === 'mph' ? 'mph' : 'km/h',
          gear: String(pose.gear), revs: pose.rpm / entry.spec.redlineRpm,
        },
      });
      wear.update({
        damage: { front: pose.dentFront, rear: pose.dentRear, left: pose.dentLeft, right: pose.dentRight },
        car: state, originS, dt, cockpit: false, renderHeight,
      });
      const { sprite } = label;
      label.show(pose.health);
      sprite.visible = !photo;
      sprite.position.copy(model.root.position);
      const far = sprite.position.distanceTo(eye.setFromMatrixPosition(viewer.matrixWorld));
      const tall = TAG_SIZE + far * TAG_PER_METRE;
      sprite.scale.set(tall * TAG_ASPECT, tall, 1);
      sprite.position.y += TAG_HEIGHT + tall / 2;
    },
    dispose() {
      group.removeFromParent();
      label.sprite.material.map?.dispose();
      label.sprite.material.dispose();
      wear.dispose();
      model.dispose();
    },
  };
}
