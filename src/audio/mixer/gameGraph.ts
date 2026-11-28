/** Single canonical SoundGraph factory shared by the AudioWorkletProcessor and offline/unit tests. */

import { EngineRig } from '../engine/engineRig';
import { ChassisDsp } from '../world/chassisDsp';
import { EnvDsp } from '../world/envDsp';
import { PoliceDsp } from '../world/policeDsp';
import { TrafficDsp } from '../world/trafficDsp';
import { SoundGraph } from './graph';

/**
 * Create the complete Coastline SoundGraph with all DSP modules registered once.
 * Note: EnvDsp owns EventsDsp internally, so EventsDsp must NOT be registered separately.
 */
export function createGameGraph(sampleRate = 48_000, initialBlockSize = 128): SoundGraph {
  const graph = new SoundGraph(sampleRate, initialBlockSize);
  graph.registerModule(new EngineRig(sampleRate, graph.samples, initialBlockSize));
  graph.registerModule(new ChassisDsp(sampleRate, graph.samples, initialBlockSize));
  graph.registerModule(new EnvDsp(sampleRate, graph.samples, initialBlockSize));
  graph.registerModule(new TrafficDsp(sampleRate, graph.samples, initialBlockSize));
  graph.registerModule(new PoliceDsp(sampleRate, graph.samples, initialBlockSize));
  return graph;
}
