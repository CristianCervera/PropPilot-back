import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const UPLOADS_DIR = path.resolve(
  process.cwd(),
  process.env.UPLOADS_DIR ?? 'uploads',
);
mkdirSync(UPLOADS_DIR, { recursive: true });

export const UPLOAD_URL_PREFIX = '/uploads/';
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGES_PER_REQUEST = 12;

type ImageType = { ext: '.jpg' | '.png' | '.webp' | '.gif'; mediaType: string };

const MEDIA_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
} as const;

/** File names we generate ourselves: `<uuid>.<ext>`. */
const UPLOAD_NAME = /^[0-9a-f-]{36}\.(?:jpg|png|webp|gif)$/;

/** URLs a property may reference: our own uploads or remote https images. */
export const isAllowedImageUrl = (url: string) =>
  (url.startsWith(UPLOAD_URL_PREFIX) && UPLOAD_NAME.test(url.slice(UPLOAD_URL_PREFIX.length))) ||
  /^https:\/\/[^\s"'<>]+$/.test(url);

/**
 * Detects the image type from the file's magic bytes. The client-sent MIME
 * type and file name are not trusted: an HTML file declared as image/png must
 * never be stored (and later served) with an extension a browser would render.
 */
export function detectImageType(buf: Buffer): ImageType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mediaType: 'image/jpeg' };
  }
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: '.png', mediaType: 'image/png' };
  }
  if (buf.length >= 6 && ['GIF87a', 'GIF89a'].includes(buf.toString('latin1', 0, 6))) {
    return { ext: '.gif', mediaType: 'image/gif' };
  }
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    return { ext: '.webp', mediaType: 'image/webp' };
  }
  return null;
}

/** Writes an already-validated image under a random name and returns its URL. */
export async function saveUpload(data: Buffer, type: ImageType): Promise<string> {
  const name = `${randomUUID()}${type.ext}`;
  await writeFile(path.join(UPLOADS_DIR, name), data, { flag: 'wx' });
  return `${UPLOAD_URL_PREFIX}${name}`;
}

/** Deletes local upload files (remote URLs and unknown names are ignored). */
export async function deleteUploads(urls: Iterable<string>) {
  await Promise.all(
    [...urls]
      .filter((url) => url.startsWith(UPLOAD_URL_PREFIX))
      .map((url) => path.basename(url))
      .filter((name) => UPLOAD_NAME.test(name))
      .map((name) => unlink(path.join(UPLOADS_DIR, name)).catch(() => undefined)),
  );
}

/** Reads a `/uploads/<file>` URL from disk, refusing anything outside UPLOADS_DIR. */
export async function readUpload(url: string) {
  const target = path.resolve(UPLOADS_DIR, path.basename(url));
  const ext = path.extname(target).toLowerCase() as keyof typeof MEDIA_TYPES;
  const mediaType = MEDIA_TYPES[ext];
  if (!mediaType) return null;
  try {
    return { mediaType, data: (await readFile(target)).toString('base64') };
  } catch {
    return null;
  }
}
