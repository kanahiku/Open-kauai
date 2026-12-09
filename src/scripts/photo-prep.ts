/**
 * Makes a photo small enough to send. Vercel caps a request body at about 4.5 MB, so a photo that is already
 * under `targetBytes` is sent as it is. A bigger one is resized and re-saved as JPEG until it fits.
 */

const SIDES = [2400, 1800, 1400, 1100];
const QUALITIES = [0.85, 0.75, 0.65];

export async function shrinkPhoto(file: File, targetBytes: number): Promise<File> {
  if (file.size <= targetBytes) return file;

  const bitmap = await createImageBitmap(file);
  const name = file.name.replace(/\.[^.]+$/, '') || 'photo';

  for (const side of SIDES) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) break;
    // White behind everything, so transparent PNG areas do not turn black in JPEG.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    for (const quality of QUALITIES) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= targetBytes) return new File([blob], `${name}.jpg`, { type: 'image/jpeg' });
    }
  }

  bitmap.close();
  throw new Error('Photo could not be made small enough');
}

export function fileSizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}
