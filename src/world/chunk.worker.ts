import { buildChunk, transferables } from './buildChunk';
import type { WorkerRequest } from './chunkTypes';
import type { SunDirection } from './sunShadow';

let sun: SunDirection = [0.6, 0.25, -0.75];

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
};

scope.onmessage = ({ data }) => {
  if (data.type === 'init') {
    sun = data.sun;
    return;
  }
  const chunk = buildChunk(data.index, data.lod, sun);
  scope.postMessage(chunk, transferables(chunk));
};
