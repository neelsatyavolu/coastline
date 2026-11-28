/** Saving the picture on the canvas as a PNG file. */

const two = (n: number): string => String(n).padStart(2, '0');

export const photoName = (at: Date): string =>
  `coastline-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-`
  + `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.png`;

function download(blob: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  // The download reads the address after the click returns.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/**
 * Must be called in the same task as the frame was drawn: the game keeps no
 * drawing buffer, and the browser clears it once the frame is shown.
 */
export function savePhoto(
  canvas: Pick<HTMLCanvasElement, 'toBlob'>, name: string, deliver: (blob: Blob, name: string) => void = download,
): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('The browser gave no picture.'));
      deliver(blob, name);
      resolve(name);
    }, 'image/png');
  });
}
