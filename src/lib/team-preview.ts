import sharp from 'sharp';
import { addWatermark } from './watermark';

// Measure a small copy so a portrait with lots of white paper above the
// head doesn't look tiny in the stack. Keep all the ink in the square.
async function framePortrait(source: sharp.Sharp) {
  const { width, height } = await source.metadata();
  if (!width || width !== height) return;
  const size = 96;
  const thumbnail = await source.clone().resize(size, size).png().toBuffer();
  const { info } = await sharp(thumbnail)
    .trim({ background: 'white', threshold: 24 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const top = -(info.trimOffsetTop || 0);
  if (top < size / 4) return;
  const left = -(info.trimOffsetLeft || 0);
  const edge = Math.max(info.width, Math.ceil(info.height / 0.86), 64);
  if (edge >= size) return;
  const scale = width / size;
  const side = Math.ceil(edge * scale);
  const offset = (center: number) =>
    Math.max(0, Math.min(width - side, Math.round(center * scale - side / 2)));
  source.extract({
    left: offset(left + info.width / 2),
    top: offset(top + info.height / 2),
    width: side,
    height: side,
  });
}

export async function watermarkedPreview(original: string, group: boolean) {
  const source = sharp(Buffer.from(original.split(',')[1], 'base64'));
  if (!group) await framePortrait(source);
  const bytes = await source
    .resize({ width: group ? 640 : 320, withoutEnlargement: true })
    .png()
    .toBuffer();
  const small = `data:image/png;base64,${bytes.toString('base64')}`;
  const image = await addWatermark(small, group ? 'corner' : 'circle');
  if (!image || image === small) throw new Error('Preview unavailable');
  return image;
}
