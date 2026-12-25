/** Shared types and constants of the traffic simulation. */
import { wrapAngle } from '../../core/math';
import { lateralX, roadHeading, roadSlopeX } from '../../world/road';
import { specOf } from '../specs';

export type TrafficLevel = 'off' | 'light' | 'busy';
/** +1 drives towards increasing distance (the player's way), -1 comes the other way. */
export type Direction = 1 | -1;

/** Lane centres: right-hand traffic, positive offsets towards the ocean. */
export const LANE = 1.9;
/** How long a slower driver lets someone sit behind before waving them past. */
export const PATIENCE = 7;
export const pulledOver = (car: { readonly held: number }): boolean => car.held >= PATIENCE;

export interface Vehicle {
  readonly id: number;
  readonly kind: number;
  readonly paint: number;
  readonly plate: number;
  readonly dir: Direction;
  /** Distance down the road and offset from its centre. */
  readonly s: number;
  readonly u: number;
  /** Speed along its direction of travel; briefly negative after a hard hit. */
  readonly v: number;
  /** Sideways speed in `u`. */
  readonly vu: number;
  /** Heading away from the lane, positive turning right. */
  readonly yaw: number;
  readonly yawRate: number;
  readonly cruise: number;
  /** Where in the lane this driver likes to sit. */
  readonly bias: number;
  /** Last longitudinal acceleration, m/s². */
  readonly accel: number;
  /** Seconds left of being knocked about. */
  readonly stun: number;
  /** Seconds a faster player has been stuck behind; past `PATIENCE` it pulls over. */
  readonly held: number;
  /** Rolled distance of the wheels, radians. */
  readonly wheel: number;
  /** The lane it is in, or moving into: 0 beside the centre line, 2 by the verge. */
  readonly lane: 0 | 1 | 2;
  /** Seconds since it last chose a new lane. */
  readonly since: number;
  /** Set for one step when the driver leans on the horn: how long to sound it. */
  readonly horn?: number;
}

/** What the simulation knows about the player's car. */
export interface Player {
  /** Where the middle of its body is. */
  readonly s: number;
  readonly u: number;
  /** Speed along increasing distance. */
  readonly vs: number;
  /** Half the body's length and width, from the car's spec. */
  readonly halfLength: number;
  readonly halfWidth: number;
  /** How hard it presses whoever it is stuck behind to move over; 1 (or absent) is a patient driver. */
  readonly push?: number;
}

/** World heading (0 faces -Z, positive turns right). */
export const headingOf = (car: Vehicle): number =>
  wrapAngle(roadHeading(car.s) + (car.dir > 0 ? 0 : Math.PI) + car.yaw);

export const worldX = (car: Pick<Vehicle, 's' | 'u'>): number => lateralX(car.s, car.u);

/** How far `s` advances per metre driven here. */
export const perMetre = (s: number): number => 1 / Math.hypot(1, roadSlopeX(s));

export const halfLength = (car: Vehicle): number => specOf(car.kind).length / 2;
export const halfWidth = (car: Vehicle): number => specOf(car.kind).width / 2;
/** How far a vehicle, however it is turned, reaches along and across its lane. */
export const reachAlong = (car: Vehicle): number =>
  halfLength(car) * Math.abs(Math.cos(car.yaw)) + halfWidth(car) * Math.abs(Math.sin(car.yaw));
export const reachAcross = (car: Vehicle): number =>
  halfWidth(car) * Math.abs(Math.cos(car.yaw)) + halfLength(car) * Math.abs(Math.sin(car.yaw));
