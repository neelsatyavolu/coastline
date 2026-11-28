/**
 * The car lab, `?lab=cars&car=<id>&mute`: one car on a plain road under the game's
 * sky, for checking a built model. Query options (all optional): `view`, `paint`
 * (index), `steer` (-1..1), `brake` (0/1), `speed` (m/s, spins the wheels),
 * `debug` (hub, axle and steering axis markers, and the spec's box).
 * `window.carLab` drives it from scripts: `set({ view, paint, steer, brake, speed, debug })`, `info()`,
 * `pick(x, y)` (what a pixel shows, in the car's frame).
 */
import * as THREE from 'three';
import { createLoader } from '../core/assets';
import { createSky } from '../world/sky';
import { createCarModel, type CarModel } from './carModel';
import { CARS, carById } from './catalog';
import { bodyAhead, type CarEntry } from './catalog/types';
import { REQUIRED_NODES, OPTIONAL_NODES, WHEELS } from './modelContract';
import { spawn, type CarState } from './physics';

export const LAB_VIEWS = ['chase', 'far', 'front34', 'rear34', 'side', 'top', 'cockpit', 'hood', 'bumper', 'wheel'] as const;
type LabView = (typeof LAB_VIEWS)[number];

interface LabState {
  car: string; view: LabView; paint: number; steer: number; brake: number; speed: number; debug: boolean;
}

function readQuery(): LabState {
  const q = new URLSearchParams(location.search);
  const number = (key: string, fallback: number): number => {
    const value = Number(q.get(key));
    return q.has(key) && Number.isFinite(value) ? value : fallback;
  };
  const view = q.get('view') as LabView;
  return {
    car: carById(q.get('car') ?? '').spec.id,
    view: LAB_VIEWS.includes(view) ? view : 'front34',
    paint: Math.max(0, Math.round(number('paint', 0))),
    steer: THREE.MathUtils.clamp(number('steer', 0), -1, 1),
    brake: number('brake', 0) > 0 ? 1 : 0,
    speed: number('speed', 0),
    debug: q.has('debug'),
  };
}

/** Orbit positions around the car: [x, y, z] of the eye, and where it looks. */
function orbit(view: LabView, entry: CarEntry): { eye: THREE.Vector3; aim: THREE.Vector3; fov: number } {
  const { halfLength: l, halfWidth: w } = entry.spec;
  const aim = new THREE.Vector3(0, 0.55, 0);
  const chase = entry.look.chase;
  switch (view) {
    case 'chase': return { eye: new THREE.Vector3(0, chase.height, chase.distance), aim: new THREE.Vector3(0, 0.92, -2.6), fov: 55 };
    case 'far': return { eye: new THREE.Vector3(0, chase.height * 1.8, chase.distance * 1.78), aim: new THREE.Vector3(0, 0.92, -2.6), fov: 55 };
    case 'front34': return { eye: new THREE.Vector3(w * 3.2, 1.5, -l * 2), aim, fov: 40 };
    case 'rear34': return { eye: new THREE.Vector3(-w * 3.2, 1.5, l * 2), aim, fov: 40 };
    case 'side': return { eye: new THREE.Vector3(l * 3.4, 0.6, 0), aim: new THREE.Vector3(0, 0.6, 0), fov: 35 };
    default: return { eye: new THREE.Vector3(0, l * 3.6, 0.01), aim: new THREE.Vector3(0, 0, 0), fov: 40 };
  }
}

function roadGround(): THREE.Group {
  const ground = new THREE.Group();
  const asphalt = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 200).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x2b2d2f, roughness: 0.92 }),
  );
  asphalt.receiveShadow = true;
  ground.add(asphalt);
  const paint = new THREE.MeshStandardMaterial({ color: 0xd8d6cc, roughness: 0.7 });
  for (const x of [-3.6, 3.6]) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 200).rotateX(-Math.PI / 2), paint);
    line.position.set(x, 0.003, 0);
    ground.add(line);
  }
  return ground;
}

/** Hub, axle and steering axis markers, and the spec's length and width as a box. */
function debugMarkers(model: CarModel, entry: CarEntry): THREE.Group {
  const group = new THREE.Group();
  const red = new THREE.MeshBasicMaterial({ color: 0xff3b2f, depthTest: false });
  for (const key of WHEELS) {
    const hub = model.root.getObjectByName(`hub_${key}`)!;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), red);
    dot.position.copy(hub.position);
    dot.renderOrder = 9;
    group.add(dot);
    const axle = new THREE.Vector3(...((hub.getObjectByName(`spin_${key}`)?.userData.axle as number[]) ?? [1, 0, 0]));
    group.add(new THREE.ArrowHelper(axle, hub.position, 0.5, 0xffb22e));
  }
  const steering = model.root.getObjectByName('steering');
  if (steering) {
    const axis = new THREE.Vector3(...((steering.userData.axis as number[]) ?? [0, 0.26, 0.966]));
    group.add(new THREE.ArrowHelper(axis, steering.getWorldPosition(new THREE.Vector3()), 0.4, 0x38e06a));
  }
  const { halfWidth, halfLength } = entry.spec;
  const middle = -bodyAhead(entry.spec);
  const box = new THREE.Box3(
    new THREE.Vector3(-halfWidth, 0, middle - halfLength), new THREE.Vector3(halfWidth, 1.3, middle + halfLength),
  );
  group.add(new THREE.Box3Helper(box, 0x38e06a));
  return group;
}

function panel(state: LabState, apply: (next: Partial<LabState>) => void): { readout: HTMLElement } {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:16px;top:16px;z-index:5;padding:12px 16px;max-width:min(360px,calc(100vw - 32px));'
    + 'background:rgb(7 19 24 / 88%);color:var(--fog,#f1f4f0);font:500 15px "Barlow Semi Condensed",sans-serif;display:grid;gap:8px';
  const select = (label: string, options: string[], value: string, on: (v: string) => void): void => {
    const row = document.createElement('label');
    row.textContent = `${label} `;
    const input = document.createElement('select');
    for (const option of options) input.add(new Option(option, option, false, option === value));
    input.addEventListener('change', () => on(input.value));
    row.append(input);
    box.append(row);
  };
  const range = (label: string, min: number, max: number, step: number, value: number, on: (v: number) => void): void => {
    const row = document.createElement('label');
    row.textContent = `${label} `;
    const input = Object.assign(document.createElement('input'), { type: 'range', min, max, step, value });
    input.addEventListener('input', () => on(Number(input.value)));
    row.append(input);
    box.append(row);
  };
  const entry = carById(state.car);
  select('Car', CARS.map((c) => c.spec.id), state.car, (car) => {
    // A different car has different paints: start the page again for it.
    const query = new URLSearchParams(location.search);
    query.set('car', car);
    query.delete('paint');
    location.search = query.toString();
  });
  select('View', [...LAB_VIEWS], state.view, (view) => apply({ view: view as LabView }));
  select('Paint', entry.look.paints.map((p, i) => `${i} ${p.name}`), `${state.paint} ${entry.look.paints[state.paint]?.name}`,
    (v) => apply({ paint: Number(v.split(' ')[0]) }));
  range('Steer', -1, 1, 0.05, state.steer, (steer) => apply({ steer }));
  range('Speed', 0, 40, 1, state.speed, (speed) => apply({ speed }));
  select('Brake', ['off', 'on'], state.brake ? 'on' : 'off', (v) => apply({ brake: v === 'on' ? 1 : 0 }));
  select('Markers', ['off', 'on'], state.debug ? 'on' : 'off', (v) => apply({ debug: v === 'on' }));
  const readout = document.createElement('pre');
  readout.style.cssText = 'margin:0;white-space:pre-wrap;color:var(--haze,#a9bbc0);font:500 13px ui-monospace,monospace';
  box.append(readout);
  document.body.append(box);
  return { readout };
}

export async function runCarLab(canvas: HTMLCanvasElement): Promise<void> {
  for (const id of ['start', 'hud']) document.getElementById(id)?.setAttribute('hidden', '');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const loader = createLoader(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  const [hdr, detail] = await Promise.all([loader.hdr('sky/sky.hdr'), loader.texture('sky/sky-detail.jpg', { repeat: false })]);
  const sky = createSky(renderer, hdr, detail);
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0.001);
  scene.environment = sky.environment;
  scene.environmentIntensity = 1.12;
  scene.add(sky.mesh, roadGround());
  const sun = new THREE.DirectionalLight(sky.sunColour, 4.9);
  sun.position.copy(sky.sunDirection).multiplyScalar(20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 60 });
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 20000);

  let state = readQuery();
  let model: CarModel | null = null;
  let markers: THREE.Group | null = null;
  let carState: CarState = spawn(0);
  let loading = Promise.resolve();
  const ui = panel(state, (next) => { void set(next); });

  const load = async (): Promise<void> => {
    model?.dispose();
    markers?.removeFromParent();
    markers = null;
    const entry = carById(state.car);
    const paint = entry.look.paints[state.paint] ?? entry.look.paints[0]!;
    model = await createCarModel(loader, entry, paint.colour);
    scene.add(model.root);
  };
  const set = (next: Partial<LabState>): Promise<void> => {
    const reload = (next.car !== undefined && next.car !== state.car) || (next.paint !== undefined && next.paint !== state.paint);
    state = { ...state, ...next, car: carById(next.car ?? state.car).spec.id };
    if (next.view !== undefined && !LAB_VIEWS.includes(next.view)) state.view = 'front34';
    if (reload) loading = loading.then(load);
    return loading;
  };
  loading = load();
  await loading;

  const info = (): object => {
    const entry = carById(state.car);
    const present = (name: string): boolean => !!model?.root.getObjectByName(name);
    return {
      car: state.car, view: state.view, draws: renderer.info.render.calls, triangles: renderer.info.render.triangles,
      memory: { ...renderer.info.memory },
      missing: REQUIRED_NODES.filter((n) => !present(n)), optional: OPTIONAL_NODES.filter(present),
      hubs: Object.fromEntries(WHEELS.map((k) => [k, model?.root.getObjectByName(`hub_${k}`)?.position.toArray().map((v) => +v.toFixed(3))])),
      credit: entry.look.credit,
    };
  };
  /** What the pixel (x, y) shows: the mesh and the point in the car's frame, to place parts. */
  const pick = (x: number, y: number): object | null => {
    if (!model) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera);
    const hit = ray.intersectObject(model.root, true)[0];
    if (!hit) return null;
    const local = model.body.worldToLocal(hit.point.clone());
    return { name: hit.object.name, parent: hit.object.parent?.name, point: local.toArray().map((v) => +v.toFixed(3)) };
  };
  Object.assign(window, { carLab: { set, info, pick, ready: () => loading } });

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!model) return;
    const entry = carById(state.car);
    carState = {
      ...carState, vf: state.speed, steerAngle: state.steer * 0.5, brake: state.brake,
      drivetrain: { ...carState.drivetrain, gear: 1 },
    };
    model.update(carState, 0, dt, {
      sunVisibility: 1, offroad: 0,
      readout: { speed: Math.round(state.speed * 3.6), unit: 'km/h', gear: '1', revs: Math.min(1, state.speed / 40) },
    });
    // The lab car stands still at the origin.
    model.root.position.set(0, 0, 0);
    model.root.rotation.set(0, 0, 0);
    model.root.updateMatrixWorld(true);
    model.setCockpitView(state.view === 'cockpit');
    if (state.debug && !markers) scene.add((markers = debugMarkers(model, entry)));
    if (!state.debug && markers) { markers.removeFromParent(); markers = null; }

    const mount = state.view in entry.look.mounts ? entry.look.mounts[state.view as keyof typeof entry.look.mounts] : null;
    if (mount) {
      camera.position.set(...mount.eye).applyMatrix4(model.body.matrixWorld);
      camera.lookAt(new THREE.Vector3(...mount.aim).applyMatrix4(model.body.matrixWorld));
      camera.fov = mount.fov;
    } else {
      const shot = orbit(state.view, entry);
      camera.position.copy(shot.eye);
      camera.lookAt(shot.aim);
      camera.fov = shot.fov;
    }
    const { clientWidth: width, clientHeight: height } = canvas;
    if (canvas.width !== Math.round(width * renderer.getPixelRatio())) renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    renderer.info.reset();
    renderer.render(scene, camera);
    const { draws, triangles, missing, optional } = info() as Record<string, unknown>;
    ui.readout.textContent = `${draws} draws, ${triangles} triangles (with shadows)\n`
      + `missing: ${(missing as string[]).join(' ') || 'nothing'}\nalso has: ${(optional as string[]).join(' ')}`;
  });
}
