/**
 * The seam for adding things to the world. A feature may keep its own objects
 * in the scene, add objects to each terrain chunk, animate per frame, and push
 * back against the player's car. Register new features in `features.ts`.
 */
import type * as THREE from 'three';
import type { Audio } from '../audio/audio';
import type { View } from '../camera/rig';
import type { CarEntry, CarId, CarSpec } from '../car/catalog/types';
import type { PatrolReport } from '../car/patrolDash';
import type { PatrolMode } from '../patrol/feature';
import type { GearKind } from '../patrol/gear';
import type { DriveStyle } from '../car/driveStyle';
import type { AutopilotPass } from '../game/autopilotPass';
import type { CarState, Controls } from '../car/physics';
import type { PitTarget } from '../car/pit';
import type { Damage } from '../car/damage/state';
import type { Loader } from '../core/assets';
import type { Quality } from '../render/quality';
import type { Box } from '../traffic/sim/collision';
import type { Traffic } from '../traffic/sim/traffic';
import type { TrafficLevel, Vehicle } from '../traffic/sim/state';
import type { MapMarker } from '../ui/minimap';
import type { Lod } from '../world/chunkTypes';
import type { Sky } from '../world/sky';
import type { ConditionsId } from '../world/conditions/presets';
import type { EventBus, GameEvent } from './events';

export interface FeatureContext {
  readonly renderer: THREE.WebGLRenderer;
  readonly loader: Loader;
  readonly sky: Sky;
  /** Where to report what happens in the game. */
  readonly events: EventBus;
  /** The features made before this one, in `FEATURES` order. */
  readonly features?: readonly Feature[];
  /** The car the player starts in. */
  readonly entry?: CarEntry;
}

export interface FrameContext {
  /** Seconds of unpaused play. */
  readonly time: number;
  /** Seconds since the last frame; 0 while paused. */
  readonly dt: number;
  /** The player's distance down the road. */
  readonly carS: number;
  /**
   * Render origin as a distance down the road: a point at distance `s` is drawn
   * at `z = -(s - originS)`. It jumps in steps of 1920.
   */
  readonly originS: number;
  readonly camera: THREE.PerspectiveCamera;
  /** The rear-view mirror's camera while a mirror shows: what it sees is on screen too. */
  readonly mirror?: THREE.Camera | null;
  /** The player's car in world space (`z = -s`, not shifted by the origin). */
  readonly car: CarState;
  readonly speed: number;
  readonly view: View;
  /** Height in pixels of the target the scene is drawn into. */
  readonly renderHeight: number;
  readonly quality: Quality;
  /** How much other traffic the player asked for. */
  readonly traffic: TrafficLevel;
  /** Present once sound has started. */
  readonly audio: Audio | null;
  readonly sirenVolume?: number;
  readonly horn?: boolean;
  /** What has happened since the last unpaused frame; each event appears once. */
  readonly happened: readonly GameEvent[];
  /**
   * The car is driving itself (title screen and watch mode): nothing in
   * `happened` then is the player's doing, so it should not score or be chased.
   */
  readonly selfDriving: boolean;
  /** The car being driven. */
  readonly carId: CarId;
  /** The units the player reads speeds and distances in. */
  readonly units: 'mph' | 'kmh';
  /** The marks the player's car is showing. */
  readonly damage: Damage;
  /** Every vehicle the features report on the road now, for whatever must drive round them. */
  vehicles(): readonly Vehicle[];
  /** Where a feature has closed the road, as a distance down it, or null. */
  closedAt(): number | null;
}

export interface ChunkContent {
  /** Objects in chunk-local space: X and Y as in the world, `z = -(s - s0)`. */
  readonly objects: readonly THREE.Object3D[];
  /** Hide when the chunk is more than this many chunks from the car. */
  readonly reach?: number;
  /** Frees whatever this chunk's objects own (not shared templates). */
  dispose(): void;
}

export interface CollisionResult {
  readonly car: CarState;
  /** Closing speed of a fresh hit in m/s, for sound and camera. */
  readonly impact: number;
}

/** What the game asks of the patrol. */
export interface PatrolControl {
  /** Where the cruiser starts; the feature's next `reset` sets the chase going from there. */
  begin(mode: PatrolMode, spec: CarSpec): CarState;
  /** Back on the nearest street, with whatever chase is on carrying on. */
  recover(spec: CarSpec, car: CarState): CarState;
  /** A shift is on: R puts the cruiser back on the road rather than starting over. */
  readonly onShift: boolean;
  /** The time of day the shift has come to, when it set out at golden hour. */
  readonly hour: ConditionsId | null;
  /** Calls for spikes or a roadblock. */
  call(kind: GearKind): void;
  /** How fast time runs: below 1 during the hit that ends a chase. */
  readonly rate: number;
  /** The suspect's car for the camera to show, and whether they are in custody. */
  readonly quarry: { readonly x: number; readonly z: number; readonly held: boolean } | null;
  /** What the button at the end of a shift does. */
  set restart(run: () => void);
  /** Gives a scene lit as the evening will be, or null when the hour is not going to change. */
  set rehearse(run: () => THREE.Scene | null);
}

export interface Feature {
  /** Live traffic at the current physics step, for the fleeing driver. */
  readonly trafficSim?: Traffic;
  /** Live report for the cruiser's in-car terminal. */
  patrolReport?(cruiser: CarState): PatrolReport | undefined;
  readonly patrol?: PatrolControl;
  cycleTarget?(direction: -1 | 1): void;
  pickTarget?(ray: THREE.Ray): (() => void) | undefined;
  /** Added to the scene once. The feature positions its children itself. */
  readonly group?: THREE.Object3D;
  /** Called when a chunk is shown. Must be deterministic in `index` and cheap. */
  buildChunk?(index: number, lod: Lod): ChunkContent | null;
  update?(frame: FrameContext): void;
  /**
   * Top speed in m/s the self-driving car should hold, e.g. behind another car.
   * `lane` is the offset it is moving to when it is passing, else undefined.
   */
  autopilotLimit?(car: CarState, style?: DriveStyle, lane?: number): number | null;
  /**
   * Once a physics step while the car drives itself: the offset across the road
   * to hold while passing traffic, and a speed to keep under (to drop back from
   * a pass it has given up); null to keep its lane. `autopilotLane` comes first.
   */
  autopilotPass?(car: CarState, style: DriveStyle, dt: number, spec: CarSpec): AutopilotPass | null;
  /**
   * Offset across the road the self-driving car should hold instead of its lane
   * (`now`), and where it is heading (`ahead`: the gap in a roadblock, past the
   * spikes it is swerving round); null to keep its lane. Speed limits are then
   * judged from `ahead`, so a queue beyond the roadblock in the lane it swerves
   * through does not stop it.
   */
  autopilotLane?(car: CarState): { readonly now: number; readonly ahead: number } | null;
  /** The player's car has just been put back on the road, here. */
  /** `keep` when a car is only being put back on the road, with the world as it has been left. */
  reset?(car: CarState, keep?: boolean): void;
  /**
   * The garage has put a different car on the road (paused or on the title
   * screen), just after `reset`. Police, damage and scoring hook in here.
   */
  carChanged?(entry: CarEntry): void;
  /** The player has just taken the wheel from the self-driving car. */
  takeOver?(): void;
  /** The player pressed Enter while driving. */
  interact?(): void;
  /** The player pressed T while driving: jump to a friend. */
  warp?(): void;
  /** This feature's cars that can be PITted now. */
  spinnable?(): readonly PitTarget[];
  /** The player pressed V while driving: PIT the car lined up. */
  pit?(): void;
  /** The pedals and wheel to use for this physics step, given the player's; never called while the car drives itself. */
  steer?(car: CarState, controls: Controls, spec: CarSpec, dt: number): Controls;
  /** Once, the speed of a hit that should shake the camera, else 0. */
  jolt?(): number;
  /**
   * Set when damage is part of the game: it stays on, R does not repair it, and
   * hits mark the car as if `dentScale` times as fast.
   */
  readonly sharedDamage?: { readonly dentScale: number };
  /** The marks to show instead of these, e.g. on a wreck. */
  shows?(damage: Damage): Damage;
  /** True once when the car should be made whole again. */
  mends?(): boolean;
  /** Where this feature wants the road around it kept clear of traffic, or null. */
  closes?(): number | null;
  /** Other vehicles on the road, as drawn this frame, for features that must steer round them. */
  vehicles?(): readonly Vehicle[];
  /** Height above the road a camera at this world point needs to stay out of things. */
  headroom?(x: number, z: number): number;
  /** The share of the way from one world point to another before a wall, for the chase camera to stay this side of. */
  openView?(x0: number, z0: number, x1: number, z1: number): number;
  /** Footprints other road users must keep out of (police cars and roadblocks). */
  blocks?(): readonly Box[];
  /** Once, a distance down the road to put the player's car back at (after being busted). */
  relocate?(): number | null;
  /** Vehicles to show on the road strip. */
  mapMarkers?(): readonly MapMarker[];
  /**
   * Runs after each fixed physics step on the player's car, whose figures are
   * `spec`; return null when nothing is touching.
   */
  collide?(car: CarState, dt: number, spec: CarSpec): CollisionResult | null;
}

export type FeatureFactory = (context: FeatureContext) => Promise<Feature>;
