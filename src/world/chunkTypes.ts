export const CHUNK_LENGTH = 120;

/** Level of detail: 0 is full detail, 1 is the simplified distant coast. */
export type Lod = 0 | 1;

export interface MeshData {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly uv?: Float32Array;
  /** Per-vertex material data; meaning depends on the surface. */
  readonly data?: Float32Array;
  readonly index: Uint32Array;
}

export const SCATTER_KINDS = [
  'grass', 'tallGrass', 'goldGrass', 'shrub', 'sage', 'toyon', 'fern',
  'iceplant', 'iceBloom', 'poppy', 'lupine', 'goldfield', 'daisy',
  'cypress', 'pine', 'redwood', 'oak', 'eucalyptus', 'snag', 'log', 'stump',
  'reflector', 'pole',
] as const;

export type ScatterKind = (typeof SCATTER_KINDS)[number];

/** x, y, z, yaw, width scale, height scale, tint, sun visibility */
export const INSTANCE_STRIDE = 8;

export interface ChunkData {
  readonly index: number;
  readonly lod: Lod;
  readonly terrain: MeshData;
  readonly road: MeshData;
  readonly foam: MeshData | null;
  readonly steel: MeshData | null;
  readonly timber: MeshData | null;
  readonly concrete: MeshData | null;
  readonly scatter: Partial<Record<ScatterKind, Float32Array>>;
}

export interface BuildRequest {
  readonly type: 'build';
  readonly index: number;
  readonly lod: Lod;
}

export interface InitRequest {
  readonly type: 'init';
  /** Unit vector towards the sun in world space. */
  readonly sun: readonly [number, number, number];
}

export type WorkerRequest = BuildRequest | InitRequest;
