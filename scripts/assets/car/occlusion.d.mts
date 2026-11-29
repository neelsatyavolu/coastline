export function occlusionOf(
  triangles: Float32Array,
  positions: Float32Array,
  normals: Float32Array,
  options: { readonly distance: number; readonly voxel: number; readonly floor: number },
): Float32Array;
