import type { SunDirection } from '../sunShadow';
import { buildGrassTile } from './grassTile';

export type GrassRequest =
  | { readonly type: 'init'; readonly sun: SunDirection }
  | { readonly type: 'build'; readonly tile: number };

let sun: SunDirection = [0.6, 0.25, -0.75];

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<GrassRequest>) => void) | null;
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
};

scope.onmessage = ({ data }) => {
  if (data.type === 'init') {
    sun = data.sun;
    return;
  }
  const tile = buildGrassTile(data.tile, sun);
  scope.postMessage(tile, [tile.data.buffer as ArrayBuffer, tile.bounds.buffer as ArrayBuffer]);
};
