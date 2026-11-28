/**
 * Rain around the camera, spray off the player's rear tyres, and in the cockpit
 * drops on the windscreen and the wipers clearing them.
 */
import * as THREE from 'three';
import {
  DROP_FRAGMENT, DROP_VERTEX, SCREEN_FRAGMENT, SCREEN_VERTEX, SPRAY_FRAGMENT, SPRAY_VERTEX,
} from './rainShaders';
import { roofUniform } from './shelter';

const DROPS = 9000;
const PUFFS = 480;
const BOX = new THREE.Vector3(32, 18, 32);
const SCREEN = new THREE.Vector2(1.6, 0.8);
/** How much further out the windscreen hangs than it is sized for. */
const SCREEN_DEPTH = 1.6;

export interface RainFrame {
  readonly camera: THREE.Camera;
  readonly time: number;
  readonly dt: number;
  /** The player's velocity in m/s. */
  readonly velocity: THREE.Vector3;
  readonly speed: number;
  readonly contacts: readonly THREE.Vector3[];
  /** The car body, when the camera is in the cockpit. */
  readonly cockpit: THREE.Object3D | null;
  readonly beam: { readonly position: THREE.Vector3; readonly direction: THREE.Vector3; readonly power: number };
  /** The player's car is in a tunnel: no spray, and the windscreen dries. */
  readonly roofed: boolean;
}

export interface Rain {
  readonly group: THREE.Group;
  set(rain: number, ambient: THREE.Color): void;
  update(frame: RainFrame): void;
}

function streaks(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(DROPS * 4);
  // A fixed sequence, so the rain is the same every time.
  let state = 7;
  const random = (): number => ((state = (state * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = DROPS;
  return geometry;
}

export function createRain(): Rain {
  const group = new THREE.Group();
  group.name = 'rain';
  const ambient = { value: new THREE.Color(0.4, 0.42, 0.45) };
  const rainAmount = { value: 0 };

  const dropUniforms = {
    uCentre: { value: new THREE.Vector3() }, uBox: { value: BOX }, uTime: { value: 0 },
    uFall: { value: new THREE.Vector3(1.6, -10.5, 0.8) }, uCarVelocity: { value: new THREE.Vector3() },
    uNear: { value: 0.4 }, uBeamPos: { value: new THREE.Vector3() }, uBeamDir: { value: new THREE.Vector3(0, 0, -1) },
    uBeamPower: { value: 0 }, uAmbient: ambient, uRain: rainAmount, uRoof: roofUniform,
  };
  const drops = new THREE.Mesh(streaks(), new THREE.ShaderMaterial({
    uniforms: dropUniforms, vertexShader: DROP_VERTEX, fragmentShader: DROP_FRAGMENT,
    transparent: true, depthWrite: false, fog: false,
  }));

  const sprayGeometry = new THREE.InstancedBufferGeometry();
  sprayGeometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  sprayGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  const puffAttribute = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const lifeAttribute = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS), 1).setUsage(THREE.DynamicDrawUsage);
  sprayGeometry.setAttribute('aPuff', puffAttribute);
  sprayGeometry.setAttribute('aLife', lifeAttribute);
  const spray = new THREE.Mesh(sprayGeometry, new THREE.ShaderMaterial({
    uniforms: { uAmbient: ambient }, vertexShader: SPRAY_VERTEX, fragmentShader: SPRAY_FRAGMENT,
    transparent: true, depthWrite: false, fog: false,
  }));

  const screenUniforms = {
    // Water on the glass, which outlasts the rain by a moment under a roof.
    uTime: { value: 0 }, uRain: { value: 0 }, uSpeed: { value: 0 }, uSize: { value: SCREEN }, uAmbient: ambient,
  };
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN.x, SCREEN.y), new THREE.ShaderMaterial({
    uniforms: screenUniforms, vertexShader: SCREEN_VERTEX, fragmentShader: SCREEN_FRAGMENT,
    transparent: true, depthWrite: false, fog: false,
  }));
  screen.name = 'windscreen rain';
  screen.renderOrder = 20;

  for (const mesh of [drops, spray, screen]) mesh.frustumCulled = false;
  drops.renderOrder = 9;
  spray.renderOrder = 7;
  group.add(drops, spray);

  // Spray: positions, velocities and ages, simulated on the CPU.
  const position = new Float32Array(PUFFS * 3);
  const velocity = new Float32Array(PUFFS * 3);
  const age = new Float32Array(PUFFS).fill(1);
  const life = new Float32Array(PUFFS).fill(1);
  let next = 0;
  let owed = 0;
  let seed = 11;
  const random = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const eye = new THREE.Vector3();

  const emit = (from: THREE.Vector3, carVelocity: THREE.Vector3, speed: number): void => {
    const i = next;
    next = (next + 1) % PUFFS;
    position.set([from.x + (random() - 0.5) * 0.3, from.y + 0.1, from.z + (random() - 0.5) * 0.3], i * 3);
    const keep = 0.45 + random() * 0.3;
    velocity.set([
      carVelocity.x * keep + (random() - 0.5) * 2.5, 0.8 + random() * 1.8 + speed * 0.02,
      carVelocity.z * keep + (random() - 0.5) * 2.5,
    ], i * 3);
    age[i] = 0;
    life[i] = 0.7 + random() * 0.8;
  };

  const placeScreen = (body: THREE.Object3D, camera: THREE.Camera): void => {
    if (screen.parent !== body) body.add(screen);
    eye.copy(camera.getWorldPosition(eye));
    body.worldToLocal(eye);
    // Ahead of the driver's eyes and leaning back, centred on the car. Then pushed
    // away from the eye, which looks the same from the seat but lets the dash and
    // pillars hide whatever of the glass and blades would be drawn across them.
    screen.position.set(0, eye.y + 0.02, eye.z - 0.95).sub(eye).multiplyScalar(SCREEN_DEPTH).add(eye);
    screen.scale.setScalar(SCREEN_DEPTH);
    screen.rotation.set(-1.05, 0, 0);
  };

  return {
    group,
    set(rain, light) {
      rainAmount.value = rain;
      screenUniforms.uRain.value = rain;
      ambient.value.copy(light);
      group.visible = rain > 0;
      if (rain <= 0) screen.removeFromParent();
    },
    update(frame) {
      if (rainAmount.value <= 0) return;
      const { camera, dt } = frame;
      camera.getWorldPosition(dropUniforms.uCentre.value);
      dropUniforms.uTime.value = frame.time;
      dropUniforms.uCarVelocity.value.copy(frame.velocity);
      dropUniforms.uNear.value = frame.cockpit ? 2.4 : 0.5;
      dropUniforms.uBeamPos.value.copy(frame.beam.position);
      dropUniforms.uBeamDir.value.copy(frame.beam.direction);
      dropUniforms.uBeamPower.value = frame.beam.power;

      const glass = screenUniforms.uRain;
      glass.value = THREE.MathUtils.damp(glass.value, frame.roofed ? 0 : rainAmount.value, 1.6, dt);
      owed += frame.roofed ? 0 : dt * Math.min(frame.speed, 60) * 1.6 * rainAmount.value;
      while (owed >= 1 && frame.speed > 4) {
        owed -= 1;
        for (const contact of frame.contacts) emit(contact, frame.velocity, frame.speed);
      }
      if (frame.speed <= 4) owed = 0;
      for (let i = 0; i < PUFFS; i++) {
        if (age[i]! >= 1) {
          puffAttribute.setXYZW(i, 0, -1e5, 0, 0);
          lifeAttribute.setX(i, 1);
          continue;
        }
        age[i] = Math.min(1, age[i]! + dt / life[i]!);
        const k = i * 3;
        const drag = Math.exp(-dt * 2.2);
        velocity[k] = velocity[k]! * drag;
        velocity[k + 2] = velocity[k + 2]! * drag;
        velocity[k + 1] = velocity[k + 1]! * drag - 1.5 * dt;
        position[k] = position[k]! + velocity[k]! * dt;
        position[k + 1] = position[k + 1]! + velocity[k + 1]! * dt;
        position[k + 2] = position[k + 2]! + velocity[k + 2]! * dt;
        puffAttribute.setXYZW(i, position[k]!, position[k + 1]!, position[k + 2]!, 0.5 + age[i]! * 2.6);
        lifeAttribute.setX(i, age[i]!);
      }
      puffAttribute.needsUpdate = true;
      lifeAttribute.needsUpdate = true;
      sprayGeometry.instanceCount = PUFFS;

      if (frame.cockpit) {
        placeScreen(frame.cockpit, camera);
        screen.visible = true;
        screenUniforms.uTime.value = frame.time;
        screenUniforms.uSpeed.value = frame.speed;
      } else {
        screen.visible = false;
      }
    },
  };
}
