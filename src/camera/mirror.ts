/**
 * The rear-view mirror of the cockpit and bonnet views: the scene drawn again
 * looking back into a small target at 60 Hz, then laid, reversed, over the top
 * of the picture. Where it sits on screen is a CSS box (`.rear-mirror`).
 */
import * as THREE from 'three';
import { createRateClock } from '../core/rateClock';
import { fullscreenPass } from '../render/fullscreen';
import { lens } from '../world/conditions/lens';
import type { View } from './rig';

export const MIRROR = {
  width: 512,
  height: 128,
  /** Redraws a second. */
  rate: 60,
  /** Vertical field of view; about 60 degrees across at 4:1. */
  fov: 17,
  /** The road is only kept a few hundred metres behind the car. */
  far: 500,
} as const;

/** Where the lens sits in the car's frame, and a point far behind that it looks at. */
const EYE = [0, 1.22, 0.1] as const;
const AIM = [0, 0.7, 30] as const;

export const mirrorShown = (view: View): boolean => view === 'cockpit' || view === 'hood';

const aim = new THREE.Vector3();

/** Fixes the mirror's lens to the car's body, looking back. */
export function aimMirror(camera: THREE.PerspectiveCamera, body: THREE.Object3D): void {
  // Tells the scene's per-frame effects this is a second look, not the next frame.
  camera.userData.rearView = true;
  body.updateWorldMatrix(true, false);
  camera.position.set(...EYE).applyMatrix4(body.matrixWorld);
  camera.up.set(0, 1, 0).transformDirection(body.matrixWorld);
  camera.lookAt(aim.set(...AIM).applyMatrix4(body.matrixWorld));
  if (camera.aspect !== MIRROR.width / MIRROR.height || camera.far !== MIRROR.far) {
    Object.assign(camera, { fov: MIRROR.fov, aspect: MIRROR.width / MIRROR.height, near: 0.5, far: MIRROR.far });
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
}

/** Reverses the picture and gives it the main grade's tone curve and colour. */
const GLASS = /* glsl */ `
uniform sampler2D uView;
uniform float uExposure;
uniform float uNight;
varying vec2 vUv;
vec3 filmic(vec3 c) {
  const mat3 input_ = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 output_ = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = input_ * c;
  vec3 a = c * (c + 0.0245786) - 0.000090537;
  vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081;
  return clamp(output_ * (a / b), 0.0, 1.0);
}
void main() {
  vec3 colour = filmic(texture(uView, vec2(1.0 - vUv.x, vUv.y)).rgb * 0.9 * uExposure);
  float light = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  colour = mix(colour, vec3(light) * vec3(0.72, 0.9, 1.3), uNight * 0.6 * (1.0 - smoothstep(0.0, 0.3, light)));
  colour *= mix(vec3(0.93, 1.0, 1.09), vec3(1.06, 0.995, 0.91), smoothstep(0.04, 0.72, light));
  gl_FragColor = vec4(pow(max(colour, 0.0), vec3(1.0 / 2.2)), 1.0);
}`;

/** Lays the mirror's picture on the screen, exposed for the conditions as the main one is. */
export const createMirrorGlass = (view: THREE.Texture): THREE.ShaderMaterial => fullscreenPass(GLASS, {
  uView: { value: view }, uExposure: lens.uExposure, uNight: lens.uNight,
});

/** What the mirror needs of the stage. */
export interface MirrorSubject {
  readonly scene: THREE.Scene;
  readonly ocean: { update(time: number, camera: THREE.Camera): void };
  readonly car: { readonly root: THREE.Object3D; readonly body: THREE.Object3D };
}

export interface Mirror {
  /**
   * Call once the car has moved, before the features update: returns the camera
   * looking back, or null while this view has no mirror.
   */
  aim(view: View): THREE.Camera | null;
  /** Call after the main picture is on the canvas. */
  render(dt: number, time: number): void;
  /** Off for measuring what the mirror costs. */
  enabled: boolean;
}

export function createMirror(renderer: THREE.WebGLRenderer, subject: MirrorSubject, before: HTMLElement): Mirror {
  const camera = new THREE.PerspectiveCamera();
  const target = new THREE.WebGLRenderTarget(MIRROR.width, MIRROR.height, {
    type: THREE.HalfFloatType, samples: 4, resolveDepthBuffer: false,
  });
  const clock = createRateClock(MIRROR.rate);

  const triangle = new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const quad = new THREE.Mesh(triangle, createMirrorGlass(target.texture));
  quad.frustumCulled = false;
  const screen = new THREE.Scene().add(quad);
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const frame = document.createElement('div');
  frame.className = 'rear-mirror';
  frame.setAttribute('aria-hidden', 'true');
  frame.hidden = true;
  before.before(frame);

  // Left out: whatever asks to be (`userData.notInMirror`), and sprites, which are
  // sized in pixels of the main picture and would come out huge in a target this small.
  // Things are added after the mirror is made (the damage smoke with each car), so the list is
  // drawn up again whenever the scene's top level changes, and once a second for deeper additions.
  let left: THREE.Object3D[] = [];
  let listed = '';
  let draws = 0;
  const leftOut = (): THREE.Object3D[] => {
    const top = subject.scene.children.map((child) => child.id).join(',');
    if (top !== listed || draws++ % 60 === 0) {
      listed = top;
      left = [];
      subject.scene.traverse((object) => {
        if (object instanceof THREE.Points || object.userData.notInMirror) left.push(object);
      });
    }
    return left;
  };

  let shown = false;
  let enabled = true;
  /** The glass in canvas CSS pixels from the bottom left; measured when first needed. */
  let box: { x: number; y: number; width: number; height: number } | null = null;
  const whole = new THREE.Vector4();
  addEventListener('resize', () => { box = null; });

  const measure = (): NonNullable<typeof box> => {
    const outer = frame.getBoundingClientRect();
    const x = outer.left + frame.clientLeft;
    const top = outer.top + frame.clientTop;
    return { x, y: renderer.domElement.clientHeight - top - frame.clientHeight, width: frame.clientWidth, height: frame.clientHeight };
  };

  const draw = (time: number): void => {
    // The lens is inside the car, which would fill the picture.
    const hidden = [subject.car.root, ...leftOut()].filter((object) => object.visible);
    for (const object of hidden) object.visible = false;
    const shadows = renderer.shadowMap.autoUpdate;
    // The shadows drawn for the main picture serve again.
    renderer.shadowMap.autoUpdate = false;
    // The sea's grid only covers what its camera faces; the next frame turns it back.
    subject.ocean.update(time, camera);
    renderer.setRenderTarget(target);
    renderer.render(subject.scene, camera);
    renderer.shadowMap.autoUpdate = shadows;
    for (const object of hidden) object.visible = true;
  };

  const lay = (): void => {
    box ??= measure();
    renderer.getViewport(whole);
    renderer.setRenderTarget(null);
    renderer.setViewport(box.x, box.y, box.width, box.height);
    renderer.setScissor(box.x, box.y, box.width, box.height);
    renderer.setScissorTest(true);
    renderer.render(screen, flat);
    renderer.setScissorTest(false);
    renderer.setViewport(whole);
  };

  return {
    aim(view) {
      const next = enabled && mirrorShown(view);
      if (next !== shown) {
        shown = next;
        frame.hidden = !next;
        // The HUD makes room for it on narrow windows.
        document.body.classList.toggle('mirrored', next);
        box = null;
        clock.force();
      }
      if (!shown) return null;
      aimMirror(camera, subject.car.body);
      return camera;
    },
    render(dt, time) {
      if (!shown) return;
      if (clock.due(dt)) draw(time);
      lay();
    },
    get enabled() { return enabled; },
    set enabled(next: boolean) { enabled = next; },
  };
}
