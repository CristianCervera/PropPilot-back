import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const UPLOADS_DIR = path.resolve(
  process.cwd(),
  process.env.UPLOADS_DIR ?? 'uploads',
);
mkdirSync(UPLOADS_DIR, { recursive: true });

const MEDIA_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
} as const;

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
