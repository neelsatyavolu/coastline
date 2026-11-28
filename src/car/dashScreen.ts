/** The live display on the cockpit dash, drawn to match the model's layout. */
import * as THREE from 'three';

export interface DashReadout {
  readonly speed: number;
  readonly unit: string;
  readonly gear: string;
  /** 0..1 of the rev range. */
  readonly revs: number;
}

export interface DashScreen {
  readonly texture: THREE.CanvasTexture;
  draw(readout: DashReadout): void;
}

const SIZE = 512;

/** Engine speed in thousands of rpm, to one decimal: `revs` is 0..1 of the redline. */
export const rpmLabel = (revs: number, redlineRpm: number): string =>
  String(Math.round((revs * redlineRpm) / 100) / 10);

export function createDashScreen(redlineRpm: number): DashScreen {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  let last = '';

  return {
    texture,
    draw({ speed, unit, gear, revs }) {
      const lit = Math.round(Math.max(0, Math.min(1, revs)) * 12);
      const key = `${speed}|${gear}|${lit}|${unit}`;
      if (key === last) return;
      last = key;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.fillStyle = '#000';
      context.fillRect(0, 0, SIZE, SIZE);
      // The model maps this texture upside down.
      context.setTransform(1, 0, 0, -1, 0, SIZE);
      for (let i = 0; i < 12; i++) {
        context.fillStyle = i < lit ? (i < 7 ? '#38e06a' : i < 10 ? '#ffb326' : '#ff3b2f') : '#1c242a';
        context.fillRect(44 + i * 36, 122, 28, 30);
      }
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = '#fff';
      context.font = '600 170px "Barlow Semi Condensed", sans-serif';
      context.fillText(gear, SIZE / 2, 268);
      context.font = '600 66px "Barlow Semi Condensed", sans-serif';
      context.fillText(String(speed), 106, 262);
      context.fillText(rpmLabel(revs, redlineRpm), 406, 262);
      context.fillStyle = '#8fa4ac';
      context.font = '500 28px "Barlow Semi Condensed", sans-serif';
      context.fillText(unit, 106, 316);
      context.fillText('rpm x1000', 406, 316);
      context.fillStyle = '#123c9c';
      context.fillRect(44, 352, 424, 42);
      context.fillStyle = '#fff';
      context.fillText('Coastline', SIZE / 2, 374);
      texture.needsUpdate = true;
    },
  };
}
