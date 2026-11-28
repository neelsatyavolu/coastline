/**
 * A star crack in the windscreen, seen from the driver's seat. It hangs where
 * the glass is, so the dash and pillars hide whatever would run across them.
 */
import * as THREE from 'three';
import type { CarModel } from '../carModel';
import type { CarLook } from '../catalog/types';

/** Where it sits from the driver's eyes: across, up and ahead, m. */
const FROM_EYE = [0.3, 0.04, -1.45] as const;
const SIZE = 0.7;
const PIXELS = 512;
const SPOKES = 13;

/** Jagged lines from the point of the blow, joined by broken rings. */
function draw(c: CanvasRenderingContext2D): void {
  let seed = 41;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const centre = PIXELS / 2;
  const at = (angle: number, radius: number): [number, number] =>
    [centre + Math.cos(angle) * radius, centre + Math.sin(angle) * radius];
  const line = (points: ReadonlyArray<readonly [number, number]>, width: number, alpha: number): void => {
    // A dark edge under a bright one reads against both sky and road.
    for (const [colour, offset] of [[`rgba(10,14,16,${alpha * 0.6})`, 1.8], [`rgba(236,246,250,${alpha})`, 0]] as const) {
      c.strokeStyle = colour;
      c.lineWidth = width;
      c.beginPath();
      points.forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x + offset, y + offset));
      c.stroke();
    }
  };
  const spokes = Array.from({ length: SPOKES }, (_, i) => {
    let angle = ((i + random() * 0.6) / SPOKES) * Math.PI * 2;
    const reach = centre * (0.35 + random() * 0.62);
    const points: [number, number][] = [at(angle, 4)];
    for (let r = 18; r < reach; r += 16 + random() * 26) {
      angle += (random() - 0.5) * 0.16;
      points.push(at(angle, r));
    }
    line(points, 1 + random() * 1.8, 0.95);
    return { angle, reach };
  });
  for (const radius of [26, 58, 104]) {
    spokes.forEach((spoke, i) => {
      const other = spokes[(i + 1) % spokes.length]!;
      if (random() < 0.3 || Math.min(spoke.reach, other.reach) < radius) return;
      line([at(spoke.angle, radius * (0.85 + random() * 0.3)), at(other.angle, radius * (0.85 + random() * 0.3))], 1, 0.75);
    });
  }
  const bruise = c.createRadialGradient(centre, centre, 0, centre, centre, 30);
  bruise.addColorStop(0, 'rgba(240,248,250,0.85)');
  bruise.addColorStop(1, 'rgba(240,248,250,0)');
  c.fillStyle = bruise;
  c.fillRect(centre - 30, centre - 30, 60, 60);
}

export interface Crack {
  /** 0 for none, up to 1. */
  update(level: number): void;
  /** Frees the texture and material; the mesh goes with the car. */
  dispose(): void;
}

export function createCrack(car: CarModel, look: CarLook): Crack {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PIXELS;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D canvas for the cracked windscreen.');
  draw(context);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), material);
  mesh.name = 'windscreen crack';
  // Under the rain on the glass.
  mesh.renderOrder = 19;
  const [x, y, z] = look.mounts.cockpit.eye;
  mesh.position.set(x + FROM_EYE[0], y + FROM_EYE[1], z + FROM_EYE[2]);
  mesh.visible = false;
  car.body.add(mesh);

  return {
    update(level) {
      mesh.visible = level > 0;
      if (level <= 0) return;
      material.opacity = 0.45 + 0.5 * level;
      mesh.scale.setScalar(0.45 + 0.75 * level);
    },
    dispose() {
      map.dispose();
      material.dispose();
    },
  };
}
