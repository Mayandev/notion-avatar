export { preparePhoto } from './prepare-photo';
export function pngName(index: number, total: number) {
  return index === total - 1
    ? 'team.png'
    : `avatar-${String(index + 1).padStart(2, '0')}.png`;
}
export async function downloadTeam(images: string[], transparent = false) {
  const { zipSync } = await import('fflate');
  const files: Record<string, Uint8Array> = {};
  const exporter = transparent ? await import('./avatar-export') : null;
  for (let i = 0; i < images.length; i += 1) {
    // Decode one portrait at a time to bound memory on mobile.
    let image = images[i];
    if (exporter) {
      // eslint-disable-next-line no-await-in-loop
      image = await exporter.exportPng(image, 0, true);
    }
    files[pngName(i, images.length)] = Uint8Array.from(
      atob(image.split(',')[1]),
      (s) => s.charCodeAt(0),
    );
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }),
  );
  a.download = 'notion-team.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
