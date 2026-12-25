/** The upper 384 rows of the shared screen texture drive the cluster, the rest the mobile terminal. */
import * as THREE from 'three';
import { drawTownMap } from '../patrol/town/map';
import type { CarSpec } from './catalog/types';
import type { DashReadout, DashScreen } from './dashScreen';
import { speedOf, type CarState } from './physics';

export type PatrolReport = {
  readonly watching: true;
  readonly name?: string;
  readonly speed?: number;
} | {
  readonly watching: false;
  readonly name: string;
  readonly cruiser: CarState;
  readonly car: CarState;
  readonly outcome: 'caught' | 'escaped' | null;
  readonly disabled: boolean;
  readonly held: number;
  readonly siren: string;
};

const ink = '#eff5f6';
const amber = '#ffb22e';
const needle = '#ff482f';
const cool = '#94dafa';
const arc = (fraction: number) => Math.PI * (0.76 + Math.min(1, fraction) * 1.48);

export function createPatrolDash(spec: CarSpec): DashScreen {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 768;
  const c = canvas.getContext('2d', { alpha: false })!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  c.setTransform(0.75, 0, 0, -0.75, 0, 768);
  c.textAlign = 'center';
  c.textBaseline = 'middle';

  function text(value: string, x: number, y: number, size: number, colour = ink) {
    c.fillStyle = colour;
    c.font = '600 ' + size + 'px "Barlow Semi Condensed", sans-serif';
    c.fillText(value, x, y);
  }
  function disc(x: number, y: number, radius: number, colour: string | CanvasGradient) {
    c.fillStyle = colour;
    c.beginPath();
    c.arc(x, y, radius, 0, Math.PI * 2);
    c.fill();
  }
  function dial(x: number, label: string, value: number, max: number, major: number) {
    c.save();
    c.translate(x, 192);
    const face = c.createRadialGradient(0, 0, 40, 0, 0, 176);
    face.addColorStop(0, '#161b20');
    face.addColorStop(0.85, '#050709');
    face.addColorStop(1, '#29323a');
    disc(0, 0, 176, face);
    c.strokeStyle = '#da3435';
    c.lineWidth = 4;
    c.beginPath();
    c.arc(0, 0, 166, arc(0), arc(1));
    c.stroke();
    const ticks = max / major * 5;
    for (let i = 0; i <= ticks; i++) {
      const a = arc(i / ticks);
      const colour = max === 7 && i / ticks * 7000 >= spec.redlineRpm ? needle : ink;
      c.save();
      c.rotate(a);
      c.fillStyle = colour;
      if (i % 5) c.fillRect(148, -1.5, 11, 3);
      else c.fillRect(136, -3, 25, 6);
      c.restore();
      if (!(i % 5)) text(String(i / 5 * major), 109 * Math.cos(a), 109 * Math.sin(a), 30, colour);
    }
    text(label, 0, 69, 24, cool);
    c.rotate(arc(value / max));
    c.fillStyle = needle;
    c.beginPath();
    c.moveTo(-33, -6);
    c.lineTo(158, -1);
    c.lineTo(158, 1);
    c.lineTo(-33, 6);
    c.fill();
    disc(0, 0, 19, '#72797e');
    disc(0, 0, 15, '#131719');
    c.restore();
  }

  function terminal({ patrol, unit }: DashReadout) {
    c.fillStyle = '#081824';
    c.fillRect(0, 384, 1024, 640);
    c.fillStyle = '#163c4d';
    c.fillRect(0, 392, 1024, 82);
    text('HIGHWAY PATROL', 222, 434, 52);
    text('UNIT 827', 865, 434, 44, cool);
    if (patrol?.watching) {
      text('TRAFFIC RADAR', 512, 562, 56, cool);
      const speed = patrol.speed === undefined ? '–' : Math.round(patrol.speed * (unit === 'mph' ? 2.23694 : 3.6));
      text(speed + ' ' + unit, 512, 728, 160);
      text(patrol.name?.toUpperCase() ?? 'SCANNING', 512, 900, 64, amber);
      return;
    }
    if (!patrol || patrol.outcome) {
      text(!patrol ? 'ON DUTY' : patrol.outcome === 'caught' ? 'IN CUSTODY' : 'CONTACT LOST', 512, 727, 78, cool);
      return;
    }
    const { car, cruiser, siren, disabled, held } = patrol;
    const mph = unit === 'mph';
    const gap = Math.hypot(car.x - cruiser.x, car.z - cruiser.z);
    const state = held ? 'HOLD' : disabled ? 'DISABLED' : 'PURSUIT';
    text(state, 270, 566, 64, amber);
    text(String(Math.round(speedOf(car) * (mph ? 2.23694 : 3.6))), 217, 719, 168);
    text(unit, 417, 748, 48, cool);
    text(Math.round(gap * (mph ? 3.281 : 1)) + (mph ? ' FT' : ' M'), 270, 870, 68);
    c.fillStyle = '#122f40';
    c.fillRect(513, 492, 487, 413);
    c.save();
    c.translate(513, 492);
    drawTownMap(c, 487, 413, cruiser.x, cruiser.z, cruiser.heading, [{ u: car.x, s: -car.z, kind: 'rival' }]);
    c.restore();
    text('SIREN    ' + siren.toUpperCase(), 270, 965, 42, cool);
    text(patrol.name.toUpperCase(), 757, 965, 42, amber);
  }

  let last = -Infinity;
  return {
    texture,
    draw(readout) {
      const now = performance.now();
      if (now - last < 50) return;
      last = now;
      const { unit, gear, speed, revs } = readout;
      c.fillStyle = '#030608';
      c.fillRect(0, 0, 1024, 384);
      dial(183, 'RPM × 1000', revs * spec.redlineRpm / 1000, 7, 1);
      dial(841, unit, speed, unit === 'mph' ? 160 : 260, 20);
      // Charger 5.7 cluster: centre speed readout, selector to the right.
      c.fillStyle = '#6e1720';
      c.fillRect(376, 52, 272, 4);
      text(String(speed), 496, 150, 143);
      text(unit.toUpperCase(), 496, 243, 34);
      const selected = readout.patrol?.watching && speed === 0 ? 'P' : gear === 'N' || gear === 'R' ? gear : 'D';
      for (const [i, letter] of ['P', 'R', 'N', 'D'].entries()) {
        text(letter, 628, 90 + 42 * i, 33, letter === selected ? amber : '#818d99');
      }
      if (selected === 'D') text(gear, 628, 259, 29, amber);
      terminal(readout);
      texture.needsUpdate = true;
    },
  };
}
