// Browser-side: shrink a photo before upload. Phone photos are 5–12MB each; the server
// resizes to about 1,500px anyway, so sending more only makes the upload slow.
const LONG_EDGE = 2000;
const JPEG_QUALITY = 0.88;

export class ImagePrepareError extends Error {}

export async function prepareImage(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    // Applies the EXIF orientation, so phone photos come out upright.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new ImagePrepareError('이 사진 형식은 읽을 수 없어요. JPEG나 PNG로 다시 골라주세요');
  }
  try {
    const scale = Math.min(1, LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new ImagePrepareError('사진을 변환하지 못했어요');
    // Transparent PNGs (screenshots, stickers) would otherwise turn black as JPEG.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new ImagePrepareError('사진을 변환하지 못했어요'))), 'image/jpeg', JPEG_QUALITY);
    });
  } finally {
    bitmap.close();
  }
}
