import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { COMPRESSION_SPEC, processGalleryImage } from './lib/image.mjs';
import {
  MANIFEST_VERSION,
  computeDirSizeMB,
  resolveInsideTarget,
  writeFileAtomic,
  writeLastSync,
  writePhotosJson,
  writeSyncManifest
} from './lib/manifest.mjs';
import {
  buildSeedGalleryRelPath,
  runWithConcurrency,
  toRelativeWebPath
} from './lib/utils.mjs';

/**
 * Compress all photos referenced by sourcePhotosJsonPath from sourceGalleryDir
 * into targetDir/images/gallery/seed_XXXX_<sha1_8>.webp (1600px / WebP q78 + 20px LQIP),
 * automatically ignoring any unreferenced files in sourceGalleryDir.
 */
export async function runLocalSeed({
  sourcePhotosJsonPath,
  sourceGalleryDir,
  targetDir,
  concurrency = 4,
  dryRun = false,
  logger = console
}) {
  if (!sourcePhotosJsonPath) throw new Error('Missing sourcePhotosJsonPath.');
  if (!sourceGalleryDir) throw new Error('Missing sourceGalleryDir.');
  if (!targetDir) throw new Error('Missing targetDir.');

  const absPhotosPath = path.resolve(sourcePhotosJsonPath);
  const absGalleryDir = path.resolve(sourceGalleryDir);
  const absTargetDir = path.resolve(targetDir);

  if (!fs.existsSync(absPhotosPath)) {
    throw new Error(`Source photos.json not found: ${absPhotosPath}`);
  }
  if (!fs.existsSync(absGalleryDir)) {
    throw new Error(`Source gallery directory not found: ${absGalleryDir}`);
  }

  const rawData = JSON.parse(fs.readFileSync(absPhotosPath, 'utf8'));
  const categories = Array.isArray(rawData.categories) ? rawData.categories : [];
  const sourcePhotos = Array.isArray(rawData.photos) ? rawData.photos : [];

  if (sourcePhotos.length === 0) {
    throw new Error('Source photos.json contains 0 photos; refusing to seed an empty archive.');
  }

  // Pre-flight check: verify every referenced photo exists locally before compressing
  const missing = [];
  const workItems = sourcePhotos.map((photo, idx) => {
    const fileName = path.basename(String(photo.src || '').replace(/\\/g, '/'));
    const fullPath = path.join(absGalleryDir, fileName);
    if (!fileName || !fs.existsSync(fullPath)) {
      missing.push(photo.src || `(index ${idx})`);
    }
    return { photo, idx, fileName, fullPath };
  });

  if (missing.length > 0) {
    const sample = missing.slice(0, 10).join(', ');
    throw new Error(
      `Missing ${missing.length} referenced source photo(s) in ${absGalleryDir}: ${sample}`
    );
  }

  if (concurrency > 1) {
    sharp.concurrency(1);
  }

  logger.log(
    `[seed] Starting local seed compression (${workItems.length} referenced photos across ${categories.length} rolls, concurrency=${concurrency}, dryRun=${dryRun})`
  );

  let sourceBytes = 0;
  let outputBytes = 0;
  let completed = 0;

  const processedEntries = await runWithConcurrency(workItems, concurrency, async ({ photo, idx, fullPath }) => {
    const inputBuffer = fs.readFileSync(fullPath);
    sourceBytes += inputBuffer.length;
    const hash8 = crypto.createHash('sha1').update(inputBuffer).digest('hex').slice(0, 8);
    const photoId =
      photo.id !== null && photo.id !== undefined && photo.id !== '' && Number.isFinite(Number(photo.id))
        ? Number(photo.id)
        : idx + 1;
    const relPath = buildSeedGalleryRelPath(photoId, hash8);

    if (dryRun) {
      completed++;
      return {
        relPath,
        record: {
          id: photoId,
          src: toRelativeWebPath(relPath),
          thumb: photo.thumb || '',
          title: photo.title || '',
          category: photo.category,
          categoryName: photo.categoryName,
          width: photo.width,
          height: photo.height,
          aspectRatio: photo.aspectRatio,
          sortOrder: photo.sortOrder ?? idx + 1
        }
      };
    }

    const processed = await processGalleryImage(inputBuffer);
    outputBytes += processed.buffer.length;
    const destPath = resolveInsideTarget(absTargetDir, relPath);
    writeFileAtomic(destPath, processed.buffer);

    completed++;
    if (completed % 100 === 0 || completed === workItems.length) {
      logger.log(`[seed] Compressed ${completed}/${workItems.length} photo(s)...`);
    }

    return {
      relPath,
      record: {
        id: photoId,
        src: toRelativeWebPath(relPath),
        thumb: processed.thumb,
        title: photo.title || '',
        category: photo.category,
        categoryName: photo.categoryName,
        width: processed.width,
        height: processed.height,
        aspectRatio: processed.aspectRatio,
        sortOrder: photo.sortOrder ?? idx + 1
      }
    };
  });

  const seededGalleryFiles = processedEntries.map((e) => e.relPath);
  const seededPhotos = processedEntries.map((e) => e.record);
  const nowIso = new Date().toISOString();
  let prunedFiles = 0;
  let bundleSizeMB = 0;

  if (!dryRun) {
    // Prune any pre-existing gallery files not in the fresh seed set
    const activeSet = new Set(seededGalleryFiles);
    const galleryDir = resolveInsideTarget(absTargetDir, 'images/gallery');
    if (fs.existsSync(galleryDir)) {
      for (const entry of fs.readdirSync(galleryDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const rel = `images/gallery/${entry.name}`;
        if (!activeSet.has(rel)) {
          fs.unlinkSync(resolveInsideTarget(absTargetDir, rel));
          prunedFiles++;
        }
      }
    }

    writePhotosJson(absTargetDir, {
      categories,
      photos: seededPhotos
    });

    writeSyncManifest(absTargetDir, {
      version: MANIFEST_VERSION,
      mode: 'local-seed',
      updatedAt: nowIso,
      compression: { ...COMPRESSION_SPEC },
      baselinePhotoCount: seededPhotos.length,
      seededGalleryFiles,
      gallery: {},
      hero: {
        source: 'bundled',
        version: '',
        slots: []
      },
      about: null
    });

    bundleSizeMB = computeDirSizeMB(absTargetDir);

    writeLastSync(absTargetDir, {
      syncedAt: nowIso,
      mode: 'local-seed',
      trigger: 'local-seed',
      rolls: categories.length,
      photos: seededPhotos.length,
      reusedGallery: 0,
      processedGallery: seededPhotos.length,
      failedGallery: 0,
      prunedFiles,
      heroSource: 'bundled',
      aboutSource: 'bundled',
      bundleSizeMB
    });
  } else {
    bundleSizeMB = fs.existsSync(absTargetDir) ? computeDirSizeMB(absTargetDir) : 0;
  }

  const summary = {
    dryRun,
    mode: 'local-seed',
    rolls: categories.length,
    photos: seededPhotos.length,
    processedGallery: seededPhotos.length,
    prunedFiles,
    sourceMB: Number((sourceBytes / (1024 * 1024)).toFixed(2)),
    outputMB: Number((outputBytes / (1024 * 1024)).toFixed(2)),
    bundleSizeMB
  };

  logger.log('[seed] Summary:', JSON.stringify(summary));
  return summary;
}

function parseCliArgs(argv) {
  const rawArgs = argv.slice(2);
  const args = new Set(rawArgs);
  const getFlagVal = (name) => {
    const prefix = `${name}=`;
    for (let i = 0; i < rawArgs.length; i++) {
      if (rawArgs[i].startsWith(prefix)) return rawArgs[i].slice(prefix.length);
      if (rawArgs[i] === name && i + 1 < rawArgs.length) return rawArgs[i + 1];
    }
    return null;
  };

  return {
    sourcePhotosJsonPath: getFlagVal('--source-photos-json') || '',
    sourceGalleryDir: getFlagVal('--source-gallery-dir') || '',
    targetDir: getFlagVal('--target-dir') || '',
    concurrency: Number(getFlagVal('--concurrency') || 4),
    dryRun: args.has('--dry-run')
  };
}

async function main() {
  const opts = parseCliArgs(process.argv);
  await runLocalSeed(opts);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error('[seed] FATAL:', err.message);
    process.exit(1);
  });
}
