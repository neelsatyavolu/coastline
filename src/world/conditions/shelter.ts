/**
 * Where a tunnel's roof is, for the effects that must know: nothing falls or
 * lies wet under it, and every vehicle there drives with its lamps on.
 */
import * as THREE from 'three';
import { roadY } from '../road';
import { CROWN } from '../tunnel/shape';
import { inTunnel, tunnelsBetween } from '../tunnels';

/** Lamps go on this far before a portal and off this far past it (m). */
const LAMP_LEAD = 30;
/** How far behind and ahead of the camera a roof is looked for (m). */
const BEHIND = 150;
const AHEAD = 800;

/** Distance down the road drawn at scene z = 0; the tunnel feature keeps it current. */
export const renderOrigin = { s: 0 };

/** Distance down the road of a point at scene `z`. */
export const roadS = (z: number): number => renderOrigin.s - z;

/**
 * The roof in view, for shaders: the scene z of its two portals (near one
 * first) and the height under which it covers. x below y means there is none.
 */
export const roofUniform = { value: new THREE.Vector3(-1, 1, 0) };

/** Whether a point at scene `z` is under a roof. */
export const underRoof = (z: number): boolean => inTunnel(roadS(z));

/** Whether a vehicle at scene `z` is in a tunnel, or about to be. */
export const tunnelLamps = (z: number): boolean =>
  [-LAMP_LEAD, 0, LAMP_LEAD].some((ahead) => inTunnel(roadS(z) + ahead));

/** Finds the roof near the camera at scene `z`; false when none is in view. */
export function placeRoof(z: number): boolean {
  const s = roadS(z);
  const tunnel = tunnelsBetween(s - BEHIND, s + AHEAD)[0];
  if (!tunnel) {
    roofUniform.value.set(-1, 1, 0);
    return false;
  }
  const top = roadY(Math.min(tunnel.end, Math.max(tunnel.start, s))) + CROWN + 1;
  roofUniform.value.set(renderOrigin.s - tunnel.start, renderOrigin.s - tunnel.end, top);
  return true;
}
