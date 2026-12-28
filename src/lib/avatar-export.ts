// Only clear light pixels connected to the canvas edge. Enclosed paper (face,
// glasses and clothing) stays opaque. De-matte gray edges against black ink.
export function clearPaper(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
) {
  const rgba = pixels;
  const size = width * height;
  const queue = new Uint32Array(size);
  let tail = 0;
  function visit(i: number) {
    const offset = i * 4;
    if (rgba[offset + 3] !== 255) return;
    const light = Math.min(rgba[offset], rgba[offset + 1], rgba[offset + 2]);
    if (light < 12) return;
    rgba[offset] = 0;
    rgba[offset + 1] = 0;
    rgba[offset + 2] = 0;
    rgba[offset + 3] = light >= 240 ? 0 : 255 - light;
    if (light >= 192) {
      queue[tail] = i;
      tail += 1;
    }
  }
  for (let i = 0; i < width; i += 1) {
    visit(i);
    visit(size - width + i);
  }
  for (let i = 0; i < size; i += width) {
    visit(i);
    visit(i + width - 1);
  }
  for (let next = 0; next < tail; next += 1) {
    const pos = queue[next];
    if (pos % width > 0) visit(pos - 1);
    if (pos % width !== width - 1) visit(pos + 1);
    if (pos >= width) visit(pos - width);
    if (pos < size - width) visit(pos + width);
  }
}

export async function exportPng(
  src: string,
  edge: number,
  transparent: boolean,
) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const base = document.createElement('canvas');
  base.width = image.naturalWidth;
  base.height = image.naturalHeight;
  const ctx = base.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(image, 0, 0);
  if (transparent) {
    const data = ctx.getImageData(0, 0, base.width, base.height);
    clearPaper(data.data, base.width, base.height);
    ctx.putImageData(data, 0, 0);
  }
  if (!edge) return base.toDataURL('image/png');
  const canvas = document.createElement('canvas');
  canvas.width = edge;
  canvas.height = edge;
  const dest = canvas.getContext('2d');
  if (!dest) throw new Error('Canvas unavailable');
  dest.imageSmoothingQuality = 'high';
  dest.drawImage(base, 0, 0, edge, edge);
  return canvas.toDataURL('image/png');
}
