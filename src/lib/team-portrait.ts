import sharp from 'sharp';
import { generateAvatar } from './gemini';

const asPng = (buffer: Buffer) =>
  `data:image/png;base64,${buffer.toString('base64')}`;

export async function teamMember(photo: string) {
  const image = await generateAvatar('photo2avatar', photo, 'team', {
    style: 'classic',
    expression: 'smile',
    framing: 'shoulders',
    note: 'A friendly studio teammate. Simple black ink, clean rounded strokes, white paper. Keep both shoulders and upper chest. A natural relaxed closed-mouth smile.',
  });
  return { image, fallback: false };
}

// Each row shares a single ink outline. Draw all outer disks first, then
// all white interiors, so adjacent rings never cross a teammate's face.
export async function teamPortrait(avatars: string[]) {
  const count = avatars.length;
  if (count < 2 || count > 15) throw new Error('Invalid team size');
  const rows = Math.ceil(count / 5);
  const columns = Math.ceil(count / rows);
  const diameter = rows === 1 ? 768 : rows === 2 ? 576 : 448;
  const radius = diameter / 2;
  const stroke = Math.round(diameter * 0.018);
  const stride = Math.round(diameter * 0.82);
  const gap = Math.round(diameter * 0.08);
  const width = diameter + (columns - 1) * stride + 2 * stroke;
  const height = rows * diameter + (rows - 1) * gap + 2 * stroke;
  const centers = avatars.map((_, index) => {
    const row = Math.floor(index / columns);
    const length = Math.min(columns, count - row * columns);
    return {
      x:
        stroke +
        radius +
        Math.round(((index % columns) + (columns - length) / 2) * stride),
      y: stroke + radius + row * (diameter + gap),
    };
  });
  const disks = (r: number, color: string) =>
    centers
      .map(
        ({ x, y }) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`,
      )
      .join('');
  const outline =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="white"/>
    ${disks(radius, 'black')}${disks(radius - stroke, 'white')}</svg>`);

  const size = Math.round(diameter * 0.78);
  const mask =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></svg>`);
  const layers: sharp.OverlayOptions[] = [];
  // Bound peak memory for fifteen large originals. Only generated PNGs enter the compositor.
  for (let i = 0; i < count; i += 1) {
    const original = Buffer.from(avatars[i].split(',')[1], 'base64');
    // eslint-disable-next-line no-await-in-loop
    const input = await sharp(original)
      .flatten({ background: 'white' })
      .trim({ background: 'white', threshold: 24 })
      .resize(size, size, { fit: 'cover', position: 'top' })
      .composite([{ input: mask, blend: 'dest-in' }])
      .png()
      .toBuffer();
    layers.push({
      input,
      left: centers[i].x - Math.floor(size / 2),
      top: centers[i].y - Math.floor(size / 2),
    });
  }
  const png = await sharp(outline)
    .composite(layers)
    .toColourspace('b-w')
    .png()
    .toBuffer();
  return { image: asPng(png), fallback: false };
}
