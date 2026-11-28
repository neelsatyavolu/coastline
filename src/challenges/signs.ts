/** Painted boards for the speed traps and the finish gate. */
import * as THREE from 'three';
import { hazed } from '../world/atmosphere';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
export const SEA = '#071318';
export const FOG = '#f1f4f0';
export const LINE = '#ffb22e';
export const SIGN = '#0f5e49';

export type Paint = (c: CanvasRenderingContext2D, width: number, height: number) => void;

export function paintedTexture(width: number, height: number, paint: Paint): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D canvas for the road signs.');
  paint(context, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A plate with a rim and its words centred, one line under another. */
export const plate = (ground: string, ink: string, lines: readonly string[]): Paint => (c, width, height) => {
  c.fillStyle = ground;
  c.fillRect(0, 0, width, height);
  c.strokeStyle = ink;
  c.lineWidth = height * 0.045;
  c.beginPath();
  c.roundRect(height * 0.07, height * 0.07, width - height * 0.14, height * 0.86, height * 0.1);
  c.stroke();
  c.fillStyle = ink;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const size = (height * 0.66) / lines.length;
  c.font = `600 ${size}px ${FONT}`;
  lines.forEach((text, i) => c.fillText(text, width / 2, height / 2 + (i - (lines.length - 1) / 2) * size * 1.02, width * 0.84));
};

/** The board material: like the guide signs, it stays legible against the light. */
export function boardMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.5, metalness: 0.05 });
  material.emissiveMap = map;
  material.emissive.set(0xffffff);
  material.emissiveIntensity = 0.22;
  return hazed(material);
}

export async function loadSignFont(): Promise<void> {
  try {
    await document.fonts.load(`600 74px ${FONT}`);
  } catch (error) {
    console.warn('The sign lettering did not load; using the fallback face.', error);
  }
}
