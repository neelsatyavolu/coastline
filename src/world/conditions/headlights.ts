/**
 * Headlamps and tail lamps for every vehicle. The player's car gets two real
 * spot lights; every vehicle, the player's included, gets glows, reflections on
 * a wet road and beams in the air, drawn in three instanced batches. Lamp
 * positions come from each vehicle's size, so any car works.
 *
 * Other code (police) calls `drawVehicleLamps` once per vehicle per frame.
 */
import * as THREE from 'three';
import { atmosphere } from '../atmosphere';
import { patrolRoad } from '../roadProfile';
import { CONE_FRAGMENT, CONE_VERTEX, GLOW_FRAGMENT, GLOW_VERTEX, POOL_FRAGMENT, POOL_VERTEX } from './lampShaders';

const GLOWS = 1024;
const POOLS = 128;
const CONES = 256;
const BEAM_LENGTH = 26;
const HEAD = new THREE.Color(1, 0.93, 0.84);
const TAIL = new THREE.Color(1, 0.035, 0.012);

/** Where a vehicle's lamps sit, in its own space with the nose towards -Z. */
export interface LampLayout {
  readonly heads: readonly THREE.Vector3[];
  readonly tails: readonly THREE.Vector3[];
  /** Ground under the front bumper. */
  readonly front: THREE.Vector3;
}

/** Lays lamps out on a box, nose towards -Z: a pair at each end, or one for a narrow bike. */
export function layoutLamps(box: THREE.Box3): LampLayout {
  const width = box.max.x - box.min.x;
  const height = box.max.y - box.min.y;
  const centre = (box.max.x + box.min.x) / 2;
  const y = box.min.y + THREE.MathUtils.clamp(0.42 * height, 0.45, 0.95);
  const pair = (z: number, inset: number): THREE.Vector3[] => (width < 1.2
    ? [new THREE.Vector3(centre, y + 0.25, z)]
    : [new THREE.Vector3(box.min.x + inset, y, z), new THREE.Vector3(box.max.x - inset, y, z)]);
  return {
    heads: pair(box.min.z + 0.12, Math.min(0.32, width * 0.16)),
    tails: pair(box.max.z - 0.08, Math.min(0.22, width * 0.12)),
    front: new THREE.Vector3(centre, box.min.y, box.min.z),
  };
}

/** The box round an object's meshes, in the space of `frame` (an ancestor). */
export function boxIn(object: THREE.Object3D, frame: THREE.Object3D): THREE.Box3 {
  object.updateWorldMatrix(true, true);
  const inverse = frame.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  const local = new THREE.Matrix4();
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    part.copy(mesh.geometry.boundingBox!).applyMatrix4(local.multiplyMatrices(inverse, mesh.matrixWorld));
    box.union(part);
  });
  return box;
}

/** The part of a lamp mesh, out from the middle, that counts as the lamp itself, so a light bar or a high brake lamp is left out. */
const OUTER = 0.7;

/** Where the outer ends of the meshes named `name` are, in the space of `frame`; one place for a lamp in the middle, none for a model without any. */
function lampEnds(object: THREE.Object3D, frame: THREE.Object3D, name: string, end: 1 | -1): THREE.Vector3[] | null {
  const inverse = frame.matrixWorld.clone().invert();
  const points: THREE.Vector3[] = [];
  object.traverse((group) => {
    if (!group.name.startsWith(name)) return;
    group.traverse((child) => {
      const at = (child as THREE.Mesh).isMesh ? (child as THREE.Mesh).geometry.getAttribute('position') : null;
      if (!at) return;
      const local = inverse.clone().multiply(child.matrixWorld);
      for (let i = 0; i < at.count; i++) points.push(new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(local));
    });
  });
  return endsOf(points, end);
}

/** The outer ends of a cloud of lamp points; one place for a lamp in the middle, none where there is only half a pair. */
function endsOf(points: readonly THREE.Vector3[], end: 1 | -1): THREE.Vector3[] | null {
  if (!points.length) return null;
  const middleOf = (own: readonly THREE.Vector3[]): THREE.Vector3 => {
    const middle = own.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(own.length);
    return middle.setZ(end * own.reduce((most, p) => Math.max(most, p.z * end), -Infinity));
  };
  const [left, right] = [-1, 1].map((side) => points.reduce((most, p) => Math.max(most, p.x * side), 0)) as [number, number];
  if (Math.max(left, right) < 0.3) return [middleOf(points)];
  // A lamp on one side only says nothing about the other.
  if (Math.min(left, right) < 0.3) return null;
  return [middleOf(points.filter((p) => p.x < -left * OUTER)), middleOf(points.filter((p) => p.x > right * OUTER))];
}

/** A model's lamps where its own lamp meshes are, or laid out on its size where it has none. */
export function lampsOf(object: THREE.Object3D): LampLayout {
  const layout = layoutLamps(boxIn(object, object));
  return {
    ...layout,
    heads: lampEnds(object, object, 'lamps_head', -1) ?? layout.heads,
    tails: lampEnds(object, object, 'lamps_brake', 1) ?? layout.tails,
  };
}

/** How far a lamp reaches back round the corner of a car, m. */
const LAMP_DEPTH = 0.6;

/** Lamps for a shape drawn in one piece, whose vertices say which part they belong to: `isHead` and `isTail` pick out its lamps. */
export function lampsWithin(geometry: THREE.BufferGeometry, isHead: (vertex: number) => boolean, isTail: (vertex: number) => boolean): LampLayout {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const layout = layoutLamps(geometry.boundingBox!);
  const at = geometry.getAttribute('position');
  // Only those at that end: a trailer has marker lamps of the same kind all along its sides.
  const picked = (wanted: (vertex: number) => boolean, end: 1 | -1): THREE.Vector3[] => {
    const points = Array.from({ length: at.count }, (_, i) => i).filter(wanted).map((i) => new THREE.Vector3().fromBufferAttribute(at, i));
    const last = points.reduce((most, p) => Math.max(most, p.z * end), -Infinity);
    return points.filter((p) => p.z * end > last - LAMP_DEPTH);
  };
  return { ...layout, heads: endsOf(picked(isHead, -1), -1) ?? layout.heads, tails: endsOf(picked(isTail, 1), 1) ?? layout.tails };
}

export interface LampSettings {
  /** 0 off, 1 full. */
  readonly lamps: number;
  /** Water and haze in the air that show the beams. */
  readonly scatter: number;
  /** Water on the road that mirrors the lamps. */
  readonly wet: number;
  /** Lights only the vehicles at these scene z; all of them when left out. */
  readonly where?: (z: number) => boolean;
  /** Where the road stays dry whatever the weather, so nothing mirrors there. */
  readonly dry?: (z: number) => boolean;
}

export interface Lamps {
  readonly group: THREE.Group;
  set(settings: LampSettings): void;
  /** One vehicle's lamps this frame. `matrix` places its layout in the scene. */
  vehicle(matrix: THREE.Matrix4, layout: LampLayout, options?: { braking?: number; pool?: boolean; glows?: boolean }): void;
  /** Lamps added from here to the next `flush` are the player's own. */
  ownNext(): void;
  /** Sends this frame's lamps to the GPU and starts the next frame. */
  flush(camera: THREE.PerspectiveCamera, renderHeight: number): void;
  /** Shows the lamps last sent again, without the player's own, sized for the mirror's lens. */
  rearView(camera: THREE.PerspectiveCamera, renderHeight: number): void;
}

/** Glows, beam pools and beam cones. */
type Counts = readonly [number, number, number];

const additive = (material: THREE.ShaderMaterial): THREE.ShaderMaterial => Object.assign(material, {
  transparent: true, depthWrite: false, fog: false,
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
});

function instanced(capacity: number, attributes: Record<string, number>, corners: number[], index: number[]): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  geometry.setIndex(index);
  for (const [name, size] of Object.entries(attributes)) {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
  }
  geometry.instanceCount = 0;
  return geometry;
}

export function createLamps(): Lamps {
  const group = new THREE.Group();
  group.name = 'lamps';
  const shared = { uScatter: { value: 0 }, uHazeDensity: atmosphere.uHazeDensity, uHazeStart: atmosphere.uHazeStart };

  const glowGeometry = instanced(GLOWS, { aPos: 3, aAim: 3, aTint: 4, aFlag: 1 },
    [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], [0, 1, 2, 0, 2, 3]);
  const glowMaterial = additive(new THREE.ShaderMaterial({
    uniforms: { ...shared, uPixel: { value: 0.001 } }, vertexShader: GLOW_VERTEX, fragmentShader: GLOW_FRAGMENT,
  }));
  const glows = new THREE.Mesh(glowGeometry, glowMaterial);

  const poolGeometry = instanced(POOLS, { aOrigin: 3, aForward: 3, aPower: 1 },
    [-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], [0, 2, 1, 0, 3, 2]);
  const poolMaterial = additive(new THREE.ShaderMaterial({
    uniforms: { ...shared, uLength: { value: BEAM_LENGTH }, uColour: { value: HEAD.clone().multiplyScalar(0.55) } },
    vertexShader: POOL_VERTEX, fragmentShader: POOL_FRAGMENT,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
  }));
  const pools = new THREE.Mesh(poolGeometry, poolMaterial);

  // An open cone with its tip at the lamp, one unit long down -Z.
  const coneGeometry = new THREE.ConeGeometry(1, 1, 18, 1, true).translate(0, -0.5, 0).rotateX(Math.PI / 2);
  const coneMaterial = additive(new THREE.ShaderMaterial({
    uniforms: { ...shared, uColour: { value: HEAD.clone().multiplyScalar(0.05) } },
    vertexShader: CONE_VERTEX, fragmentShader: CONE_FRAGMENT, side: THREE.DoubleSide,
  }));
  const cones = new THREE.InstancedMesh(coneGeometry, coneMaterial, CONES);
  cones.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  cones.count = 0;
  for (const mesh of [glows, pools, cones]) {
    mesh.frustumCulled = false;
    mesh.renderOrder = 8;
    group.add(mesh);
  }

  let settings: LampSettings = { lamps: 0, scatter: 0, wet: 0 };
  let glowCount = 0;
  let poolCount = 0;
  let coneCount = 0;
  /** How many of each belong to other vehicles: marked this frame, and as last sent. */
  let marked: Counts | null = null;
  let others: Counts = [0, 0, 0];
  const world = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const ground = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const dip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.045);
  const scale = new THREE.Vector3();
  const tilted = new THREE.Quaternion();
  const coneScale = new THREE.Vector3(3.2, 2.2, BEAM_LENGTH);
  const matrix = new THREE.Matrix4();
  const flat = new THREE.Vector3();

  const glow = (at: THREE.Vector3, facing: THREE.Vector3 | null, colour: THREE.Color, power: number, size: number, flag: number): void => {
    if (glowCount >= GLOWS) return;
    const i = glowCount++;
    const a = glowGeometry.attributes;
    (a.aPos as THREE.InstancedBufferAttribute).setXYZ(i, at.x, at.y, at.z);
    (a.aAim as THREE.InstancedBufferAttribute).setXYZ(i, facing?.x ?? 0, facing?.y ?? 0, facing?.z ?? 0);
    (a.aTint as THREE.InstancedBufferAttribute).setXYZW(i, colour.r * power, colour.g * power, colour.b * power, size);
    (a.aFlag as THREE.InstancedBufferAttribute).setX(i, flag);
  };

  const size = (camera: THREE.PerspectiveCamera, renderHeight: number): void => {
    glowMaterial.uniforms.uPixel!.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, renderHeight);
  };
  const show = ([glowsShown, poolsShown, conesShown]: Counts): void => {
    glowGeometry.instanceCount = glowsShown;
    poolGeometry.instanceCount = poolsShown;
    cones.count = conesShown;
    glows.visible = glowsShown > 0;
    pools.visible = poolsShown > 0;
    cones.visible = conesShown > 0;
  };

  return {
    group,
    set(next) {
      settings = next;
      shared.uScatter.value = next.scatter;
      group.visible = next.lamps > 0;
      // Anything added for a frame that will not be sent is forgotten.
      if (next.lamps <= 0) {
        glowCount = poolCount = coneCount = 0;
        marked = null;
      }
    },
    vehicle(placement, layout, options = {}) {
      if (settings.lamps <= 0) return;
      const power = settings.lamps;
      placement.decompose(world, rotation, scale);
      if (settings.where && !settings.where(world.z)) return;
      const wet = settings.dry?.(world.z) ? 0 : settings.wet;
      aim.set(0, 0, -1).applyQuaternion(rotation);
      const groundY = world.y + layout.front.y;
      for (const lamp of layout.heads) {
        world.copy(lamp).applyMatrix4(placement);
        if (options.glows !== false) glow(world, aim, HEAD, 7 * power, 0.32, 0);
        if (wet > 0) glow(ground.set(world.x, groundY, world.z), null, HEAD, 2.2 * power * wet, 0.32, 1);
        if (settings.scatter > 0 && coneCount < CONES) {
          matrix.compose(world, tilted.copy(rotation).multiply(dip), coneScale);
          cones.setMatrixAt(coneCount++, matrix);
        }
      }
      const braking = options.braking ?? 0;
      aim.negate();
      for (const lamp of options.glows === false ? [] : layout.tails) {
        world.copy(lamp).applyMatrix4(placement);
        glow(world, null, TAIL, (1.4 + braking * 3.5) * power, 0.2, 0);
        if (wet > 0) glow(ground.set(world.x, groundY, world.z), null, TAIL, (0.8 + braking * 2) * power * wet, 0.24, 1);
      }
      if (options.pool !== false && poolCount < POOLS) {
        const i = poolCount++;
        world.copy(layout.front).applyMatrix4(placement);
        flat.set(-aim.x, 0, -aim.z).normalize();
        const a = poolGeometry.attributes;
        (a.aOrigin as THREE.InstancedBufferAttribute).setXYZ(i, world.x, world.y + 0.04, world.z);
        (a.aForward as THREE.InstancedBufferAttribute).setXYZ(i, flat.x, 0, flat.z);
        (a.aPower as THREE.InstancedBufferAttribute).setX(i, power);
      }
    },
    ownNext() { marked = [glowCount, poolCount, coneCount]; },
    flush(camera, renderHeight) {
      size(camera, renderHeight);
      for (const [geometry, count] of [[glowGeometry, glowCount], [poolGeometry, poolCount]] as const) {
        for (const attribute of Object.values(geometry.attributes)) {
          if (!(attribute instanceof THREE.InstancedBufferAttribute)) continue;
          attribute.clearUpdateRanges();
          attribute.addUpdateRange(0, count * attribute.itemSize);
          attribute.needsUpdate = true;
        }
      }
      cones.instanceMatrix.needsUpdate = true;
      show([glowCount, poolCount, coneCount]);
      others = marked ?? [glowCount, poolCount, coneCount];
      marked = null;
      glowCount = poolCount = coneCount = 0;
    },
    rearView(camera, renderHeight) {
      size(camera, renderHeight);
      show(others);
    },
  };
}

let current: Lamps | null = null;

/** The lamps that `drawVehicleLamps` adds to; set by `applyConditions`. */
export function useLamps(lamps: Lamps | null): void {
  current = lamps;
}

/**
 * For vehicles drawn elsewhere (police): call once a frame per vehicle with the
 * matrix that places its model (nose towards -Z) in the scene and its layout
 * from `lampsOf(model)`. Does nothing when lamps are off.
 */
export function drawVehicleLamps(matrix: THREE.Matrix4, layout: LampLayout, braking = 0): void {
  current?.vehicle(matrix, layout, { braking });
}

/** How the beams weaken with distance; under 2, and used by no other light. */
const BEAM_DECAY = 1.3;
/**
 * Flattens the first metres of a beam, as if the eye had got used to them: a car or wall at the bumper
 * is not burnt to white. In town, full of pale walls and fences, it is evened out over some ten metres;
 * the street lamps make up for the road there.
 */
const NEAR = patrolRoad ? '24.0 + 120.0 * exp( lightDistance / -9.0 )' : '24.0';
const FALLOFF = 'max( pow( lightDistance, decayExponent ), 0.01 )';
THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin
  .replace(FALLOFF, `( ${FALLOFF} + ( decayExponent < 1.5 ? ${NEAR} : 0.0 ) )`);
/**
 * A round beam gives whatever stands up thirty times the light of the road it passes over, which is seen
 * almost edge on. Real dipped beams put most of their light just under the horizon and cut it off above:
 * these do too, so the road shows and the fences and signs along it are not burnt white.
 * AXIS is how far the beams point down; the rest are slopes from the lamp to what it lights.
 */
const AXIS = 0.044;
const ROAD = patrolRoad ? 1 : 2.8;
const ABOVE = 0.35;
/** The light on the road keeps to the car's own lane, out of the faces of those coming. */
const NARROW = 60;
const IN_CONE = 'light.color = spotLight.color * spotAttenuation;';
THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin.replace(IN_CONE, `${IN_CONE}
			if ( spotLight.decay < 1.5 ) {
				vec3 off = spotLight.direction - light.direction;
				float up = dot( off, viewMatrix[ 1 ].xyz );
				float rise = up - ${AXIS.toFixed(3)};
				light.color *= mix( 1.0, ${ABOVE.toFixed(3)}, smoothstep( -0.005, 0.02, rise ) )
					+ ${ROAD.toFixed(3)} * smoothstep( -0.11, -0.045, rise ) * ( 1.0 - smoothstep( -0.012, 0.0, rise ) )
						* exp( -${NARROW.toFixed(1)} * ( dot( off, off ) - up * up ) );
			}`);

/** The player's two spot lights, aimed a little down the road from the headlamps. */
export function createBeams(layout: LampLayout): THREE.Group {
  const group = new THREE.Group();
  group.name = 'headlamp beams';
  for (const lamp of layout.heads) {
    const beam = new THREE.SpotLight(HEAD, 0, 170, 0.56, 0.65, BEAM_DECAY);
    beam.position.copy(lamp);
    beam.target.position.set(lamp.x * 1.6, layout.front.y - 0.5, lamp.z - 26);
    group.add(beam, beam.target);
  }
  return group;
}

/** Brightness of the player's beams at full strength. */
export const BEAM_CANDELA = 560;

/** Reads where traffic is drawn from its instanced meshes, so the traffic code needs no change. */
export function scanTraffic(traffic: THREE.Object3D, lamps: Lamps): void {
  const matrix = scanMatrix;
  for (const child of traffic.children) {
    const mesh = child as THREE.InstancedMesh;
    if (!mesh.isInstancedMesh || mesh.count === 0 || !mesh.visible) continue;
    const material = mesh.material as THREE.Material;
    const state = mesh.geometry.attributes.aState as THREE.BufferAttribute | undefined;
    if (material.transparent || !state) continue;
    let layout = layouts.get(mesh.geometry);
    if (layout === undefined) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!;
      const size = box.getSize(scanSize);
      // Bodies only: wheels and flat shadows are too small.
      layout = size.y > 0.8 && size.z > 1.6 ? (mesh.geometry.userData.lamps as LampLayout | undefined) ?? layoutLamps(box) : null;
      layouts.set(mesh.geometry, layout);
    }
    if (!layout) continue;
    for (let i = 0; i < mesh.count; i++) {
      // A negative brake marks a parked car, its lamps off.
      if (state.getY(i) < 0) continue;
      mesh.getMatrixAt(i, matrix);
      lamps.vehicle(matrix, layout, { braking: state.getY(i) });
    }
  }
}

const layouts = new WeakMap<THREE.BufferGeometry, LampLayout | null>();
const scanMatrix = new THREE.Matrix4();
const scanSize = new THREE.Vector3();
