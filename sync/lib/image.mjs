import sharp from 'sharp';

/**
 * Convert an arbitrary photo buffer into an EXIF-oriented WebP gallery image
 * (max 1920px long edge, quality 82) plus a 20px LQIP base64 blur-up thumb.
 */
export async function processGalleryImage(inputBuffer) {
  const base = sharp(inputBuffer, { failOn: 'none' }).rotate();

  const [mainOut, thumbBuf] = await Promise.all([
    base
      .clone()
      .resize({
        width: 1920,
        height: 1920,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true }),
    base
      .clone()
      .resize({ width: 20, height: 20, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 30 })
      .toBuffer()
  ]);

  const width = mainOut.info.width || 1920;
  const height = mainOut.info.height || 1280;
  const aspectRatio = Number((width / height).toFixed(4));
  const thumb = `data:image/webp;base64,${thumbBuf.toString('base64')}`;

  return {
    buffer: mainOut.data,
    width,
    height,
    aspectRatio,
    thumb
  };
}

/**
 * Convert a _hero photo buffer into a crisp WebP (max 2000px long edge, quality 84).
 */
export async function processHeroImage(inputBuffer) {
  const out = await sharp(inputBuffer, { failOn: 'none' })
    .rotate()
    .resize({
      width: 2000,
      height: 2000,
      fit: 'inside',
      withoutEnlargement: true
    })
    .webp({ quality: 84 })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: out.data,
    width: out.info.width,
    height: out.info.height
  };
}

/**
 * Convert an _about portrait buffer into WebP (max 1600px long edge, quality 84).
 */
export async function processAboutImage(inputBuffer) {
  const out = await sharp(inputBuffer, { failOn: 'none' })
    .rotate()
    .resize({
      width: 1600,
      height: 1600,
      fit: 'inside',
      withoutEnlargement: true
    })
    .webp({ quality: 84 })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: out.data,
    width: out.info.width,
    height: out.info.height
  };
}
