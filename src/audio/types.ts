/** Public audio interfaces, frame/event contracts, sample descriptors, and DSP hooks. */

export type CarId =
  | 'gt3'
  | 'vanquish'
  | 'emira'
  | 'taycan'
  | 'p1'
  | '765lt'
  | 'w1'
  | 'nevera'
  | 'one1'
  | 'jesko'
  | 'gt3rs'
  | 'f296'
  | 'supra'
  | 'czinger'
  | 'valkyrie'
  | '918'
  | 'laferrari'
  | 'huayra'
  | 'rb19'
  | 'm4gt3'
  | '720s'
  | 'revuelto'
  | 'patrol'
  | 'hellcat';

export type ConditionsId = 'golden' | 'dusk' | 'night' | 'rain' | 'fog';

export type CameraView =
  | 'chase'
  | 'far'
  | 'cockpit'
  | 'hood'
  | 'bumper'
  | 'wheel'
  | 'cinema'
  | 'photo';

/** `rumbler` is the low-frequency layer (Federal Signal Rumbler) played under a primary tone. */
export type SirenMode = 'off' | 'wail' | 'yelp' | 'phaser' | 'hiLo' | 'horn' | 'rumbler';

export type Vec3 = readonly [number, number, number];

export interface AudioFrame {
  readonly dt: number;
  readonly engine: {
    readonly rpm: number;
    readonly load: number;
    readonly brake: number;
    readonly speed: number;
    readonly gear: number;
    readonly redline: number;
    readonly limiter: boolean;
  };
  readonly chassis: {
    readonly speed: number;
    readonly slip: number;
    readonly offroad: number;
    readonly scrape: number;
    readonly rumble: -1 | 0 | 1;
    readonly tyreDamaged: boolean;
    readonly radiatorDamage: number;
    readonly bridgeJoint: boolean;
    readonly wet: number;
  };
  readonly env: {
    readonly walls: number;
    readonly bridge: boolean;
    readonly tunnel: number;
    readonly town: number;
    readonly conditions: ConditionsId;
    readonly seaPan: number;
  };
  readonly camera: {
    readonly view: CameraView;
    readonly pos: Vec3;
    readonly fwd: Vec3;
    readonly right: Vec3;
    readonly carPos: Vec3;
    readonly carVel: Vec3;
    readonly cut: boolean;
    readonly wheelSide?: -1 | 1;
  };
}

export interface TrafficAudioVoice {
  readonly id: number;
  readonly kind: 'four' | 'eight' | 'diesel' | 'truck' | 'bus' | 'bike' | 'supercar';
  readonly pos: Vec3;
  readonly vel: Vec3;
  readonly speed: number;
  readonly accel: number;
  readonly horn: boolean;
  readonly airBrake: boolean;
}

export interface PoliceAudioState {
  /** Siren and air horn gain, 0–1. Defaults to full level. Leaves the helicopter alone. */
  readonly volume?: number;
  readonly units: ReadonlyArray<{
    readonly id: number;
    readonly pos: Vec3;
    readonly vel: Vec3;
    readonly siren: SirenMode;
  }>;
  readonly helicopter: {
    readonly active: boolean;
    readonly pos: Vec3;
    readonly vel: Vec3;
  } | null;
}

export type AudioEvent =
  | { type: 'shift'; direction: 'up' | 'down'; gear: number }
  | { type: 'barrierImpact'; speed: number; side: -1 | 0 | 1 }
  | { type: 'vehicleCrash'; speed: number; heavy: boolean; glass: boolean }
  | { type: 'whoosh'; strength: number; pan: number }
  | { type: 'spikeHit' }
  | { type: 'bendAhead'; grade: 'tight' | 'severe'; direction: -1 | 1; distance: number }
  | { type: 'speedTrap'; record: boolean }
  | { type: 'race'; cue: 'beep' | 'go' | 'win' | 'lose' }
  | { type: 'pursuit'; cue: 'wanted' | 'escaped' | 'busted'; level?: number }
  | { type: 'score'; cue: 'nearMiss' | 'achievement' }
  | { type: 'ui'; cue: 'hover' | 'click' | 'paint' | 'carStart' | 'photoShutter' };

export interface Audio {
  setCar(id: CarId): void;
  update(frame: AudioFrame): void;
  traffic(voices: readonly TrafficAudioVoice[]): void;
  police(state: PoliceAudioState): void;
  event(e: AudioEvent): void;
  getRadioInput(): GainNode | null;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

export type BusId = 'engine' | 'chassis' | 'impact' | 'world' | 'ambience' | 'ui' | 'radio';

export type SpacePreset = 'open' | 'cutting' | 'bridge' | 'tunnel' | 'cabin';

export type SampleLicence = 'CC0' | 'CC-BY-3.0' | 'CC-BY-4.0' | 'PD' | 'Sonniss-GDC';

export interface SampleManifestEntry {
  readonly id: string;
  readonly path: string;
  readonly sampleRate: number;
  readonly channels: 1 | 2;
  readonly bytes: number;
  readonly decodedBytes: number;
  readonly sha256: string;
  readonly author: string;
  readonly sourceUrl: string;
  readonly licence: SampleLicence;
  readonly licenceUrl: string;
  readonly changes: string;
  readonly notes?: string;
  readonly loopStart: number;
  readonly loopEnd: number;
  readonly crossfadeSamples?: number;
  readonly car?: CarId;
  readonly rpm?: number;
  readonly load?: 'on' | 'off';
}

export interface SampleManifest {
  readonly version: number;
  readonly totalBytes: number;
  readonly entries: readonly SampleManifestEntry[];
}

export interface LoadedSample {
  readonly id: string;
  readonly sampleRate: number;
  readonly channels: 1 | 2;
  readonly left: Int16Array;
  readonly right?: Int16Array;
  readonly loopStart: number;
  readonly loopEnd: number;
  readonly crossfadeSamples?: number;
  readonly car?: CarId;
  readonly rpm?: number;
  readonly load?: 'on' | 'off';
}

export interface ListenerState {
  readonly pos: Vec3;
  readonly vel: Vec3;
  readonly fwd: Vec3;
  readonly right: Vec3;
}

export interface SpatialInput {
  readonly listener: ListenerState;
  readonly sourcePos: Vec3;
  readonly sourceVel: Vec3;
  readonly dRef: number;
  readonly snap?: boolean;
}

export interface SpatialParams {
  readonly distance: number;
  readonly azimuth: number;
  readonly elevation: number;
  readonly frontDot: number;
  readonly doppler: number;
  readonly gain: number;
  readonly pan: number;
  readonly itdMs: number;
  readonly rearShelfDb: number;
  readonly airLpHz: number;
  readonly overheadAmount: number;
}

export interface BusPair {
  readonly left: Float32Array;
  readonly right: Float32Array;
}

export type BusBuffers = Readonly<Record<BusId, BusPair>>;

/**
 * Optional pluggable DSP module rendered inside SoundGraph (attached by S2/S4/S5).
 * Note: SoundGraph reuses a single mutable `AudioFrame` and `ListenerState` backing store
 * across frames for zero-allocation steady-state execution; modules should read scalar fields
 * immediately rather than retaining object references across frames.
 */
export interface SoundModule {
  setCar?(id: CarId): void;
  setFrame?(frame: AudioFrame): void;
  setTraffic?(voices: readonly TrafficAudioVoice[]): void;
  setPolice?(state: PoliceAudioState): void;
  handleEvent?(event: AudioEvent): void;
  render(buses: BusBuffers, frame: AudioFrame, count: number, listener?: ListenerState): void;
}

export function defaultAudioFrame(): AudioFrame {
  return {
    dt: 1 / 60,
    engine: {
      rpm: 900,
      load: 0,
      brake: 0,
      speed: 0,
      gear: 1,
      redline: 7500,
      limiter: false,
    },
    chassis: {
      speed: 0,
      slip: 0,
      offroad: 0,
      scrape: 0,
      rumble: 0,
      tyreDamaged: false,
      radiatorDamage: 0,
      bridgeJoint: false,
      wet: 0,
    },
    env: {
      walls: 0,
      bridge: false,
      tunnel: 0,
      town: 0,
      conditions: 'golden',
      seaPan: 1,
    },
    camera: {
      view: 'chase',
      pos: [0, 2.2, 6],
      fwd: [0, 0, -1],
      right: [1, 0, 0],
      carPos: [0, 0.6, 0],
      carVel: [0, 0, 0],
      cut: false,
    },
  };
}
