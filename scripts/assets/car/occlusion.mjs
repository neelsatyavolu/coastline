// Shading in gaps and corners, worked out once and stored in the car's vertices: how
// much of the space just above each vertex other surfaces fill.

const RAYS = 48;

/** Directions over the +z hemisphere, thicker towards the pole (cosine weighted). */
const DIRECTIONS = Array.from({ length: RAYS }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / RAYS);
  const turn = i * Math.PI * (3 - Math.sqrt(5));
  return [r * Math.cos(turn), r * Math.sin(turn), Math.sqrt(1 - r * r)];
});

/** The cells of a grid `voxel` metres wide that any triangle passes through. */
function voxelise(triangles, voxel) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < triangles.length; i += 1) {
    min[i % 3] = Math.min(min[i % 3], triangles[i]);
    max[i % 3] = Math.max(max[i % 3], triangles[i]);
  }
  const size = min.map((v, a) => Math.floor((max[a] - v) / voxel) + 1);
  const cells = new Uint8Array(size[0] * size[1] * size[2]);
  const index = (x, y, z) => {
    const i = Math.floor((x - min[0]) / voxel);
    const j = Math.floor((y - min[1]) / voxel);
    const k = Math.floor((z - min[2]) / voxel);
    return i < 0 || j < 0 || k < 0 || i >= size[0] || j >= size[1] || k >= size[2] ? -1 : i + size[0] * (j + size[1] * k);
  };
  for (let t = 0; t < triangles.length; t += 9) {
    const [ax, ay, az] = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const u = [triangles[t + 3] - ax, triangles[t + 4] - ay, triangles[t + 5] - az];
    const v = [triangles[t + 6] - ax, triangles[t + 7] - ay, triangles[t + 8] - az];
    const third = Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);
    const steps = Math.max(1, Math.ceil((Math.max(Math.hypot(...u), Math.hypot(...v), third) * 2) / voxel));
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps - i; j++) {
        const [s, q] = [i / steps, j / steps];
        const cell = index(ax + u[0] * s + v[0] * q, ay + u[1] * s + v[1] * q, az + u[2] * s + v[2] * q);
        if (cell >= 0) cells[cell] = 1;
      }
    }
  }
  return { filled: (x, y, z) => { const cell = index(x, y, z); return cell >= 0 && cells[cell] === 1; } };
}

/**
 * One value per vertex, 1 in the open down to `floor` where closed in.
 * `triangles` holds the surfaces that cast, nine numbers each; `positions` and
 * `normals` hold three numbers per vertex. Surfaces further than `distance`
 * metres away do not count, so a closed cabin is not dark all over.
 */
export function occlusionOf(triangles, positions, normals, { distance, voxel, floor }) {
  const grid = voxelise(triangles, voxel);
  // Rays start clear of the cells the vertex's own surface fills.
  const lift = voxel * 1.8;
  const out = new Float32Array(positions.length / 3);
  for (let v = 0; v < out.length; v++) {
    const [px, py, pz] = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
    const length = Math.hypot(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]) || 1;
    const [nx, ny, nz] = [normals[v * 3] / length, normals[v * 3 + 1] / length, normals[v * 3 + 2] / length];
    // Two directions across the surface.
    const [hx, hy, hz] = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let [ux, uy, uz] = [hy * nz - hz * ny, hz * nx - hx * nz, hx * ny - hy * nx];
    const across = Math.hypot(ux, uy, uz);
    [ux, uy, uz] = [ux / across, uy / across, uz / across];
    const [wx, wy, wz] = [ny * uz - nz * uy, nz * ux - nx * uz, nx * uy - ny * ux];
    let covered = 0;
    for (const [a, b, c] of DIRECTIONS) {
      const [dx, dy, dz] = [ux * a + wx * b + nx * c, uy * a + wy * b + ny * c, uz * a + wz * b + nz * c];
      for (let d = voxel; d <= distance; d += voxel) {
        if (!grid.filled(px + nx * lift + dx * d, py + ny * lift + dy * d, pz + nz * lift + dz * d)) continue;
        // Near surfaces close a corner in more than far ones.
        covered += 1 - (d / distance) ** 2;
        break;
      }
    }
    out[v] = Math.max(floor, 1 - covered / RAYS);
  }
  return out;
}

/** Groups whose surfaces take the shading: the others glow, or draw a display. */
const SHADED = ['body', 'overhead', 'steering'];

/**
 * Stores the shading as vertex colours on every part drawn with a material that
 * matches `materials`. Everything but the materials matching `clear` casts it.
 */
export function bakeOcclusion(doc, groups, { materials, clear, distance = 0.18, voxel = 0.008, floor = 0.3 }) {
  const named = (p) => p.getMaterial()?.getName() ?? '';
  const casting = [...groups.values()].flat().filter((p) => !clear?.test(named(p)));
  const triangles = new Float32Array(casting.reduce((n, p) => n + p.getIndices().getCount() * 3, 0));
  const e = [0, 0, 0];
  let at = 0;
  for (const p of casting) {
    const position = p.getAttribute('POSITION');
    for (const i of p.getIndices().getArray()) { triangles.set(position.getElement(i, e), at); at += 3; }
  }
  for (const p of SHADED.flatMap((name) => groups.get(name) ?? []).filter((p) => materials.test(named(p)))) {
    const read = (semantic) => {
      const attribute = p.getAttribute(semantic);
      const out = new Float32Array(attribute.getCount() * 3);
      for (let i = 0; i < attribute.getCount(); i++) out.set(attribute.getElement(i, e), i * 3);
      return out;
    };
    const values = occlusionOf(triangles, read('POSITION'), read('NORMAL'), { distance, voxel, floor });
    const colours = new Uint8Array(values.length * 3);
    values.forEach((v, i) => colours.fill(Math.round(v * 255), i * 3, i * 3 + 3));
    p.setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(colours).setNormalized(true)
      .setBuffer(doc.getRoot().listBuffers()[0]));
  }
}
