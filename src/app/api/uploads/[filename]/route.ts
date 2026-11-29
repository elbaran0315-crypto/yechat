import { createReadStream } from 'fs';
import { stat } from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { NextResponse, type NextRequest } from 'next/server';
import { isUploadFilename, UPLOADS_DIR } from '@/lib/chat/images';
import { ownsUpload } from '@/lib/chat/store';
import { getAllowedEmail } from '@/lib/sessionEmail';

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

// Photos are private to the person who attached them: being signed in is not enough, the
// file must belong to one of their conversations. Anything else looks like a missing file.
export async function GET(request: NextRequest, { params }: { params: Promise<{ filename: string }> }) {
  const email = await getAllowedEmail(request);
  if (!email) return NextResponse.json({ error: '로그인이 필요해요' }, { status: 401 });

  const { filename } = await params;
  if (!isUploadFilename(filename) || !(await ownsUpload(email, filename))) return notFound();

  const filePath = path.join(UPLOADS_DIR, filename);
  let size: number;
  try {
    size = (await stat(filePath)).size;
  } catch {
    return notFound();
  }
  const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream<Uint8Array>;
  return new NextResponse(stream, {
    headers: {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(size),
      // Safe to cache for a year: names are random and a file never changes. `private`
      // because these are personal photos behind login.
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  });
}
