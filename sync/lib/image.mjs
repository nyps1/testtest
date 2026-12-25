import sharp from 'sharp';

export const GALLERY_MAX_EDGE = 1600;
export const GALLERY_WEBP_QUALITY = 78;
export const THUMB_MAX_EDGE = 20;
export const THUMB_WEBP_QUALITY = 30;
export const HERO_MAX_EDGE = 1600;
export const HERO_WEBP_QUALITY = 80;
export const ABOUT_MAX_EDGE = 1600;
export const ABOUT_WEBP_QUALITY = 80;

export const COMPRESSION_SPEC = Object.freeze({
  maxEdge: GALLERY_MAX_EDGE,
  quality: GALLERY_WEBP_QUALITY,
  format: 'webp',
  thumbMaxEdge: THUMB_MAX_EDGE
});

/**
 * Convert an arbitrary photo buffer into an EXIF-oriented WebP gallery image
 * (max 1600px long edge, quality 78) plus a 20px LQIP base64 blur-up thumb.
 */
export async function processGalleryImage(inputBuffer) {
  const base = sharp(inputBuffer, { failOn: 'none' }).rotate();

  const [mainOut, thumbBuf] = await Promise.all([
    base
      .clone()
      .resize({
        width: GALLERY_MAX_EDGE,
        height: GALLERY_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: GALLERY_WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true }),
    base
      .clone()
      .resize({
        width: THUMB_MAX_EDGE,
        height: THUMB_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: THUMB_WEBP_QUALITY })
      .toBuffer()
  ]);

  const width = mainOut.info.width || GALLERY_MAX_EDGE;
  const height = mainOut.info.height || Math.round((GALLERY_MAX_EDGE * 2) / 3);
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
 * Convert a _hero photo buffer into a crisp EXIF-oriented WebP
 * (max 1600px long edge, quality 80).
 */
export async function processHeroImage(inputBuffer) {
  const out = await sharp(inputBuffer, { failOn: 'none' })
    .rotate()
    .resize({
      width: HERO_MAX_EDGE,
      height: HERO_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true
    })
    .webp({ quality: HERO_WEBP_QUALITY })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: out.data,
    width: out.info.width,
    height: out.info.height
  };
}

/**
 * Convert an _about portrait buffer into an EXIF-oriented WebP
 * (max 1600px long edge, quality 80).
 */
export async function processAboutImage(inputBuffer) {
  const out = await sharp(inputBuffer, { failOn: 'none' })
    .rotate()
    .resize({
      width: ABOUT_MAX_EDGE,
      height: ABOUT_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true
    })
    .webp({ quality: ABOUT_WEBP_QUALITY })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: out.data,
    width: out.info.width,
    height: out.info.height
  };
}
