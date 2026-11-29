import { randomBytes } from 'crypto';
import { mkdir, readFile, unlink, writeFile } from 'fs/promises';
import path from 'path';
import sharp from 'sharp';

// Server-only. Photos attached to a question live in ./uploads (a bind mount in
// production), outside public/, and are served only through /api/uploads/[filename],
// which checks that the file belongs to the signed-in person.
export const UPLOADS_DIR = path.join(process.cwd(), 'uploads');

// Long edge sent to Claude. About 1,500px keeps text in screenshots readable while a
// photo stays near 2,000–3,000 tokens; it is re-sent on every later question of the
// conversation, so bigger is paid for many times.
const FULL_MAX = 1568;
const FULL_QUALITY = 85;
const THUMB_MAX = 400;
const THUMB_QUALITY = 75;

export interface StoredImage {
  path: string;
  thumbPath: string;
  mime: 'image/jpeg';
  width: number;
  height: number;
}

const FILENAME = /^[0-9a-f]{24}(_thumb)?\.jpg$/;

export function isUploadFilename(name: string): boolean {
  return FILENAME.test(name);
}

// Normalises one upload (EXIF rotation, resize, JPEG) and writes it with a thumbnail under
// a random name. Throws if sharp can't decode the bytes — i.e. it isn't an image.
export async function storeImage(buffer: Buffer): Promise<StoredImage> {
  const image = sharp(buffer, { limitInputPixels: 100_000_000 }).rotate();
  const [full, thumb] = await Promise.all([
    image
      .clone()
      .resize({ width: FULL_MAX, height: FULL_MAX, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: FULL_QUALITY })
      .toBuffer({ resolveWithObject: true }),
    image
      .clone()
      .resize({ width: THUMB_MAX, height: THUMB_MAX, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: THUMB_QUALITY })
      .toBuffer(),
  ]);
  const base = randomBytes(12).toString('hex');
  await mkdir(UPLOADS_DIR, { recursive: true });
  await writeFile(path.join(UPLOADS_DIR, `${base}.jpg`), full.data);
  await writeFile(path.join(UPLOADS_DIR, `${base}_thumb.jpg`), thumb);
  return { path: `${base}.jpg`, thumbPath: `${base}_thumb.jpg`, mime: 'image/jpeg', width: full.info.width, height: full.info.height };
}

// Missing files are ignored — the goal is just that nothing is left behind.
export async function removeImages(names: string[]): Promise<void> {
  await Promise.all(names.filter(isUploadFilename).map((name) => unlink(path.join(UPLOADS_DIR, name)).catch(() => {})));
}

export async function readImageBase64(name: string): Promise<string | null> {
  if (!isUploadFilename(name)) return null;
  try {
    return (await readFile(path.join(UPLOADS_DIR, name))).toString('base64');
  } catch {
    return null;
  }
}
