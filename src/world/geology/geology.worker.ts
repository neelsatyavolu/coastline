import { chunkGeology, geologyBuffers, type GeologyReply, type GeologyRequest } from './chunkGeology';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<GeologyRequest>) => void) | null;
  postMessage(message: GeologyReply, transfer: ArrayBuffer[]): void;
};

scope.onmessage = ({ data }) => {
  const chunk = chunkGeology(data.index, data.lod, data.sun);
  scope.postMessage({ id: data.id, ...chunk }, geologyBuffers(chunk));
};
