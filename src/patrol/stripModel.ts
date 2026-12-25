/** The spike strip as drawn: a dark folding lattice with bright teeth, thrown out from the kerb. */
import * as THREE from 'three';
import { paintedTexture } from '../challenges/signs';
import { hazed } from '../world/atmosphere';
import { TOWN_HEIGHT } from './town/ground';
import type { Strip } from './gear';

const UNROLL = 0.5;

export function createStripModel() {
  const map = paintedTexture(256, 32, (c) => {
    c.fillStyle = '#14171a';
    c.fillRect(0, 0, 256, 32);
    c.strokeStyle = '#7d858c';
    c.lineWidth = 3;
    for (let x = -16; x < 256; x += 32) {
      c.beginPath(); c.moveTo(x, 2); c.lineTo(x + 32, 30); c.moveTo(x, 30); c.lineTo(x + 32, 2); c.stroke();
    }
    c.fillStyle = '#ffb22e';
    for (let x = 0; x < 256; x += 16) c.fillRect(x + 6, 13, 4, 6);
  });
  map.wrapS = THREE.RepeatWrapping;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.05, 1), hazed(new THREE.MeshStandardMaterial({
    map, roughness: 0.5, metalness: 0.4, emissive: 0xffb22e, emissiveMap: map, emissiveIntensity: 0.25,
  })));
  mesh.visible = false;
  return {
    mesh,
    update(strip: Strip | null): void {
      mesh.visible = !!strip;
      if (!strip) return;
      const out = Math.min(1, 0.05 + strip.age / UNROLL);
      // It is thrown from the kerb, so that end stays where it is while it opens.
      const shift = strip.halfWidth * (1 - out);
      mesh.position.set(strip.x + Math.cos(strip.heading) * shift, TOWN_HEIGHT + 0.03, strip.z + Math.sin(strip.heading) * shift);
      mesh.rotation.y = -strip.heading;
      mesh.scale.set(strip.halfWidth * 2 * out, 1, strip.halfLength * 2);
    },
  };
}
