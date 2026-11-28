/** Builds the town and gantry models of chunks ahead of the car, off the main thread. */
import { buildPlacesModel, transferables } from './model';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<number>) => void) | null;
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
};

scope.onmessage = ({ data: index }) => {
  const model = buildPlacesModel(index);
  scope.postMessage({ index, model }, model ? transferables(model) : []);
};
