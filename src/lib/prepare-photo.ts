// Remove metadata, constrain pixel count and keep team batches within tab storage limits.
export async function preparePhoto(file: File, maxLength = 150000) {
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    file.size > 15 * 1024 * 1024
  )
    throw new Error('Invalid file');
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No canvas');
    const sizes = [1024, 800, 640, 512, 384];
    for (let i = 0; i < sizes.length; i += 1) {
      const edge = sizes[i];
      const scale = Math.min(1, edge / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const photo = canvas.toDataURL('image/jpeg', 0.84);
      if (photo.length <= maxLength) return photo;
    }
    throw new Error('Image too large');
  } finally {
    URL.revokeObjectURL(url);
  }
}
