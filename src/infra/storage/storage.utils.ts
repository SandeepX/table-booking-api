export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export type ImageExtension = 'jpg' | 'png' | 'webp';

export interface DetectedImage {
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: ImageExtension;
}

/**
 * Detects the image type from the file bytes only (never from the filename or
 * the client-supplied Content-Type). Supports JPEG, PNG and WebP.
 */
export function detectImageType(buffer: Buffer): DetectedImage | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { contentType: 'image/jpeg', extension: 'jpg' };
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { contentType: 'image/png', extension: 'png' };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { contentType: 'image/webp', extension: 'webp' };
  }
  return null;
}

export function buildPublicImageUrl(
  publicBaseUrl: string,
  bucket: string,
  key: string | null,
): string | null {
  if (!key) return null;
  const base = publicBaseUrl.replace(/\/+$/, '');
  const encodedKey = key
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `${base}/${encodeURIComponent(bucket)}/${encodedKey}`;
}
