import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createDriveClient } from './lib/drive.mjs';
import {
  COMPRESSION_SPEC,
  GALLERY_MAX_EDGE,
  processAboutImage,
  processGalleryImage,
  processHeroImage
} from './lib/image.mjs';
import {
  BUNDLE_WARN_MB,
  MANIFEST_VERSION,
  computeDirSizeMB,
  fileExistsNonEmpty,
  getBaselinePhotoCount,
  isCompressionSpecMatch,
  normalizeManifest,
  readPhotosJson,
  readRawSyncManifest,
  resolveInsideTarget,
  writeFileAtomic,
  writeLastSync,
  writePhotosJson,
  writeSyncManifest
} from './lib/manifest.mjs';
import {
  assertSafetyGuard,
  assignCategoryIds,
  buildDriveAboutRelPath,
  buildDriveGalleryRelPath,
  computeHeroVersion,
  extractDriveFolderId,
  getFileFingerprint,
  parseServiceAccountJson,
  runWithConcurrency,
  titleFromFilename,
  toRelativeWebPath
} from './lib/utils.mjs';

const DRIVE_ABOUT_FILE_RE = /^about-me_.+\.webp$/i;

function listRegularFiles(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => e.name);
}

function appendStepSummary(stepSummaryPath, summary) {
  if (!stepSummaryPath) return;
  try {
    const lines = [
      '### GibsonFilm Google Drive -> `gh-pages` Sync Summary',
      '',
      '| Field | Value |',
      '| :--- | :--- |',
      `| Mode | \`${summary.mode}\`${summary.dryRun ? ' (**DRY RUN**)' : ''} |`,
      `| Trigger | \`${summary.trigger}\` |`,
      `| Film Rolls | ${summary.rolls} |`,
      `| Gallery Photos | ${summary.photos} |`,
      `| Reused (Cached on Disk) | ${summary.reusedGallery} |`,
      `| Downloaded & Compressed | ${summary.processedGallery} |`,
      `| Failed / Skipped | ${summary.failedGallery} |`,
      `| Pruned Orphan Files | ${summary.prunedFiles} |`,
      `| Hero Source | \`${summary.heroSource}\` (updated: ${summary.processedHero}) |`,
      `| About Source | \`${summary.aboutSource}\` (updated: ${summary.processedAbout}) |`,
      `| Staged Bundle Size | ${summary.bundleSizeMB} MB |`,
      ''
    ];
    fs.appendFileSync(stepSummaryPath, `${lines.join('\n')}\n`, 'utf8');
  } catch (_) {
    // Non-fatal if GITHUB_STEP_SUMMARY is not writable
  }
}

/**
 * Execute an incremental Google Drive -> local gh-pages staging directory sync.
 * Accepts injected driveClient & imageProcessor for deterministic testing.
 */
export async function runDriveSync({
  targetDir,
  driveClient,
  drive,
  rootFolderId = '',
  imageProcessor = {
    processGalleryImage,
    processHeroImage,
    processAboutImage
  },
  dryRun = false,
  allowMassDelete = false,
  concurrency = 6,
  trigger = 'manual',
  logger = console,
  stepSummaryPath = process.env.GITHUB_STEP_SUMMARY || null
}) {
  if (!targetDir) {
    throw new Error('Missing targetDir for Google Drive -> gh-pages sync.');
  }
  const client = driveClient || drive;
  if (!client || typeof client.scanArchiveRoot !== 'function') {
    throw new Error('Missing driveClient with scanArchiveRoot() method.');
  }

  const absTargetDir = path.resolve(targetDir);
  if (!dryRun) {
    fs.mkdirSync(absTargetDir, { recursive: true });
  }

  if (concurrency > 1) {
    sharp.concurrency(1);
  }

  logger.log(
    `[sync] Starting Google Drive -> gh-pages sync (targetDir=${absTargetDir}, dryRun=${dryRun}, allowMassDelete=${allowMassDelete}, trigger=${trigger})`
  );

  // 1. Load previous manifest & photos.json from staged gh-pages directory
  const oldManifestRaw = readRawSyncManifest(absTargetDir);
  const oldManifest = normalizeManifest(oldManifestRaw);
  const oldPhotosJson = readPhotosJson(absTargetDir);
  const baselineCount = getBaselinePhotoCount(oldManifest, oldPhotosJson);
  const specMatches = isCompressionSpecMatch(oldManifest);

  logger.log(
    `[sync] Existing stage state: mode=${oldManifest.mode}, baseline=${baselineCount}, trackedDrive=${Object.keys(oldManifest.gallery).length}, specMatch=${specMatches}, heroSource=${oldManifest.hero.source}.`
  );

  // 2. Scan Google Drive root folder
  const scan = await client.scanArchiveRoot(rootFolderId);
  const scannedRolls = Array.isArray(scan?.rolls) ? scan.rolls : [];
  const scannedHeroFiles = Array.isArray(scan?.heroFiles) ? scan.heroFiles : [];
  const scannedAboutFile = scan?.aboutFile || null;
  const scannedTotal = scannedRolls.reduce((sum, r) => sum + (Array.isArray(r.files) ? r.files.length : 0), 0);

  logger.log(
    `[sync] Google Drive scan: ${scannedRolls.length} roll(s), ${scannedTotal} gallery photo(s), ` +
    `${scannedHeroFiles.length} _hero photo(s), _about=${scannedAboutFile ? 'yes' : 'no'}.`
  );

  // Pre-flight safety guard BEFORE any downloads, writes, or deletions
  assertSafetyGuard({
    oldCount: baselineCount,
    newCount: scannedTotal,
    allowMassDelete
  });

  const categoryIdMap = assignCategoryIds(scannedRolls);

  // 3. Build deduplicated incremental gallery work list
  const nextGalleryManifest = {};
  const uploadTasks = [];
  const queuedIds = new Set();
  const reusedIds = new Set();
  let reusedCount = 0;

  for (const roll of scannedRolls) {
    const catId = categoryIdMap.get(roll.id);
    for (const file of roll.files) {
      const fp = getFileFingerprint(file);
      const cached = oldManifest.gallery[file.id];
      const canReuse =
        specMatches &&
        cached &&
        cached.fingerprint === fp &&
        typeof cached.relPath === 'string' &&
        cached.relPath.startsWith('images/gallery/') &&
        Boolean(cached.thumb) &&
        Number.isFinite(cached.width) &&
        Number.isFinite(cached.height) &&
        Number.isFinite(cached.aspectRatio) &&
        fileExistsNonEmpty(absTargetDir, cached.relPath);

      if (canReuse) {
        if (!reusedIds.has(file.id)) {
          reusedIds.add(file.id);
          reusedCount++;
        }
        nextGalleryManifest[file.id] = {
          ...cached,
          rollName: roll.name,
          fileName: file.name
        };
      } else if (!queuedIds.has(file.id)) {
        queuedIds.add(file.id);
        uploadTasks.push({
          file,
          fp,
          catId,
          rollName: roll.name,
          relPath: buildDriveGalleryRelPath(file.id, fp)
        });
      }
    }
  }

  logger.log(`[sync] Gallery diff: ${reusedCount} unchanged on disk (reused), ${uploadTasks.length} new/modified/missing to process.`);

  let processedGalleryCount = 0;
  let failedGalleryCount = 0;
  const newlyWrittenGalleryPaths = new Set();

  await runWithConcurrency(uploadTasks, concurrency, async (task) => {
    try {
      if (dryRun) {
        nextGalleryManifest[task.file.id] = {
          fingerprint: task.fp,
          relPath: task.relPath,
          width: GALLERY_MAX_EDGE,
          height: 1067,
          aspectRatio: 1.5,
          thumb: '',
          rollName: task.rollName,
          fileName: task.file.name
        };
        processedGalleryCount++;
        return;
      }

      const rawBuf = await client.downloadFileBuffer(task.file.id);
      const processed = await imageProcessor.processGalleryImage(rawBuf);
      const destPath = resolveInsideTarget(absTargetDir, task.relPath);
      const existedBefore = fs.existsSync(destPath);
      writeFileAtomic(destPath, processed.buffer);
      if (!existedBefore) {
        newlyWrittenGalleryPaths.add(destPath);
      }

      nextGalleryManifest[task.file.id] = {
        fingerprint: task.fp,
        relPath: task.relPath,
        width: processed.width,
        height: processed.height,
        aspectRatio: processed.aspectRatio,
        thumb: processed.thumb,
        rollName: task.rollName,
        fileName: task.file.name
      };
      processedGalleryCount++;

      if (processedGalleryCount % 25 === 0 || processedGalleryCount === uploadTasks.length) {
        logger.log(`[sync] Processed ${processedGalleryCount}/${uploadTasks.length} gallery photo(s)...`);
      }
    } catch (err) {
      failedGalleryCount++;
      logger.warn(
        `[sync] Skipping unreadable photo "${task.rollName}/${task.file.name}" (${task.file.id}): ${err.message}`
      );
    }
  });

  // Post-decode safety guard so widespread decode errors cannot wipe the live archive
  const successfulGalleryCount = scannedRolls.reduce(
    (sum, r) => sum + (Array.isArray(r.files) ? r.files.filter((f) => Boolean(nextGalleryManifest[f.id])).length : 0),
    0
  );
  try {
    assertSafetyGuard({
      oldCount: baselineCount,
      newCount: successfulGalleryCount,
      allowMassDelete
    });
  } catch (err) {
    if (!dryRun && newlyWrittenGalleryPaths.size > 0) {
      for (const writtenPath of newlyWrittenGalleryPaths) {
        try {
          if (fs.existsSync(writtenPath)) {
            fs.unlinkSync(writtenPath);
          }
        } catch (cleanupErr) {
          logger.warn(`[sync] Failed to clean up aborted gallery file "${writtenPath}": ${cleanupErr.message}`);
        }
      }
    }
    throw err;
  }

  // 4. Sync optional _hero folder
  //    - >= 3 images: write/reuse images/hero-1..3.webp and set source='drive'
  //    - 1-2 images: warn and preserve existing images/hero-1..3.webp & manifest.hero
  //    - 0 images (absent/empty): set source='bundled' so overlay-frontend.mjs restores main's bundled hero slides
  let nextHeroManifest = { source: 'bundled', version: '', slots: [] };
  let processedHeroCount = 0;

  if (scannedHeroFiles.length >= 3) {
    const heroCandidates = scannedHeroFiles.slice(0, 3);
    const oldHeroBySlot = new Map((oldManifest.hero?.slots || []).map((h) => [h.slot, h]));
    const pendingHeroWrites = [];
    const candidateSlots = [];
    let allHeroOk = true;

    for (let i = 0; i < 3; i++) {
      const slot = i + 1;
      const file = heroCandidates[i];
      const fp = getFileFingerprint(file);
      const relPath = `images/hero-${slot}.webp`;
      const prev = oldHeroBySlot.get(slot);

      const canReuseHero =
        oldManifest.hero?.source === 'drive' &&
        prev &&
        prev.driveFileId === file.id &&
        prev.fingerprint === fp &&
        prev.relPath === relPath &&
        fileExistsNonEmpty(absTargetDir, relPath);

      if (canReuseHero) {
        candidateSlots.push(prev);
        continue;
      }

      try {
        if (!dryRun) {
          const rawBuf = await client.downloadFileBuffer(file.id);
          const processed = await imageProcessor.processHeroImage(rawBuf);
          pendingHeroWrites.push({ relPath, buffer: processed.buffer });
        }
        candidateSlots.push({
          slot,
          driveFileId: file.id,
          fingerprint: fp,
          relPath
        });
        processedHeroCount++;
      } catch (err) {
        allHeroOk = false;
        logger.warn(`[sync] Failed to process _hero slot ${slot} ("${file.name}"): ${err.message}`);
      }
    }

    if (allHeroOk && candidateSlots.length === 3) {
      if (!dryRun) {
        for (const item of pendingHeroWrites) {
          writeFileAtomic(resolveInsideTarget(absTargetDir, item.relPath), item.buffer);
        }
      }
      nextHeroManifest = {
        source: 'drive',
        version: computeHeroVersion(heroCandidates),
        slots: candidateSlots
      };
    } else {
      processedHeroCount = 0;
      nextHeroManifest = oldManifest.hero;
      logger.warn('[sync] Preserving existing hero slides due to incomplete _hero processing.');
    }
  } else if (scannedHeroFiles.length > 0) {
    logger.warn(
      `[sync] _hero folder has ${scannedHeroFiles.length} image(s); need 3 images to update hero slides (preserving existing hero images).`
    );
    nextHeroManifest = oldManifest.hero;
  } else {
    nextHeroManifest = { source: 'bundled', version: '', slots: [] };
  }

  // 5. Sync optional _about portrait (NEVER touches or prunes images/about/about-me.jpg!)
  let nextAboutManifest = null;
  let processedAboutCount = 0;

  if (scannedAboutFile) {
    const fp = getFileFingerprint(scannedAboutFile);
    const prev = oldManifest.about;
    const canReuseAbout =
      prev &&
      prev.driveFileId === scannedAboutFile.id &&
      prev.fingerprint === fp &&
      typeof prev.relPath === 'string' &&
      fileExistsNonEmpty(absTargetDir, prev.relPath);

    if (canReuseAbout) {
      nextAboutManifest = prev;
    } else {
      const relPath = buildDriveAboutRelPath(scannedAboutFile.id, fp);
      try {
        if (!dryRun) {
          const rawBuf = await client.downloadFileBuffer(scannedAboutFile.id);
          const processed = await imageProcessor.processAboutImage(rawBuf);
          writeFileAtomic(resolveInsideTarget(absTargetDir, relPath), processed.buffer);
        }
        nextAboutManifest = {
          driveFileId: scannedAboutFile.id,
          fingerprint: fp,
          relPath
        };
        processedAboutCount = 1;
      } catch (err) {
        logger.warn(`[sync] Failed to process _about portrait ("${scannedAboutFile.name}"): ${err.message}`);
        nextAboutManifest =
          prev && prev.relPath && fileExistsNonEmpty(absTargetDir, prev.relPath) ? prev : null;
      }
    }
  } else {
    nextAboutManifest = null;
  }

  // 6. Assemble deterministic photos.json (always subpath-safe ./images/... URLs)
  const categories = [];
  const photos = [];
  let sortOrder = 0;

  for (const roll of scannedRolls) {
    const catId = categoryIdMap.get(roll.id);
    let rollPhotoCount = 0;

    for (const file of roll.files) {
      const entry = nextGalleryManifest[file.id];
      if (!entry) continue;
      sortOrder++;
      rollPhotoCount++;
      photos.push({
        id: sortOrder,
        src: toRelativeWebPath(entry.relPath),
        thumb: entry.thumb,
        title: titleFromFilename(file.name),
        category: catId,
        categoryName: roll.name,
        width: entry.width,
        height: entry.height,
        aspectRatio: entry.aspectRatio,
        sortOrder
      });
    }

    if (rollPhotoCount > 0) {
      categories.push({ id: catId, name: roll.name });
    }
  }

  const nextPhotosJson = {
    categories,
    photos
  };
  if (nextAboutManifest?.relPath) {
    nextPhotosJson.aboutImage = toRelativeWebPath(nextAboutManifest.relPath);
  }

  // 7. Identify orphan files on disk:
  //    - images/gallery/* not in active gallery set (cleans seed_*.webp & deleted/edited gd_*.webp)
  //    - images/about/about-me_*.webp not matching active Drive _about (NEVER prunes about-me.jpg!)
  const activeRelPaths = new Set();
  for (const entry of Object.values(nextGalleryManifest)) {
    if (entry?.relPath) activeRelPaths.add(entry.relPath);
  }
  if (nextAboutManifest?.relPath) {
    activeRelPaths.add(nextAboutManifest.relPath);
  }

  const orphanRelPaths = [];
  const galleryDir = resolveInsideTarget(absTargetDir, 'images/gallery');
  for (const fileName of listRegularFiles(galleryDir)) {
    const rel = `images/gallery/${fileName}`;
    if (!activeRelPaths.has(rel)) {
      orphanRelPaths.push(rel);
    }
  }

  const aboutDir = resolveInsideTarget(absTargetDir, 'images/about');
  for (const fileName of listRegularFiles(aboutDir)) {
    if (!DRIVE_ABOUT_FILE_RE.test(fileName)) continue; // Strictly preserves about-me.jpg
    const rel = `images/about/${fileName}`;
    if (!activeRelPaths.has(rel)) {
      orphanRelPaths.push(rel);
    }
  }

  const photosJsonChanged = JSON.stringify(oldPhotosJson) !== JSON.stringify(nextPhotosJson);
  const nowIso = new Date().toISOString();
  let prunedCount = 0;
  let bundleSizeMB = 0;

  if (!dryRun) {
    // Write metadata first, then prune orphan images
    writePhotosJson(absTargetDir, nextPhotosJson);

    const nextManifest = {
      version: MANIFEST_VERSION,
      mode: 'google-drive',
      updatedAt: nowIso,
      compression: { ...COMPRESSION_SPEC },
      baselinePhotoCount: photos.length,
      seededGalleryFiles: [],
      gallery: nextGalleryManifest,
      hero: nextHeroManifest,
      about: nextAboutManifest
    };
    writeSyncManifest(absTargetDir, nextManifest);

    for (const rel of orphanRelPaths) {
      const fullPath = resolveInsideTarget(absTargetDir, rel);
      try {
        fs.unlinkSync(fullPath);
        prunedCount++;
      } catch (err) {
        logger.warn(`[sync] Failed to prune orphan "${rel}": ${err.message}`);
      }
    }
    if (prunedCount > 0) {
      logger.log(`[sync] Pruned ${prunedCount} orphan image file(s).`);
    }

    bundleSizeMB = computeDirSizeMB(absTargetDir);
    if (bundleSizeMB > BUNDLE_WARN_MB) {
      logger.warn(
        `::warning::Staged gh-pages bundle size is ${bundleSizeMB} MB (exceeds ${BUNDLE_WARN_MB} MB warning threshold of GitHub Pages 1 GB limit).`
      );
    }

    // Always refresh data/last-sync.json even on 0-change runs (60-day keepalive)
    writeLastSync(absTargetDir, {
      syncedAt: nowIso,
      mode: 'google-drive',
      trigger,
      rolls: categories.length,
      photos: photos.length,
      reusedGallery: reusedCount,
      processedGallery: processedGalleryCount,
      failedGallery: failedGalleryCount,
      prunedFiles: prunedCount,
      heroSource: nextHeroManifest.source,
      aboutSource: nextAboutManifest ? 'drive' : 'bundled',
      bundleSizeMB
    });
  } else {
    bundleSizeMB = fs.existsSync(absTargetDir) ? computeDirSizeMB(absTargetDir) : 0;
    logger.log(
      `[sync:dry-run] Would write photos.json (changed=${photosJsonChanged}), process ${processedGalleryCount} photo(s), and prune ${orphanRelPaths.length} orphan file(s).`
    );
  }

  const summary = {
    dryRun,
    mode: 'google-drive',
    trigger,
    syncedAt: nowIso,
    rolls: categories.length,
    photos: photos.length,
    reusedGallery: reusedCount,
    processedGallery: processedGalleryCount,
    failedGallery: failedGalleryCount,
    processedHero: processedHeroCount,
    heroSource: nextHeroManifest.source,
    heroVersion: nextHeroManifest.version,
    processedAbout: processedAboutCount,
    aboutSource: nextAboutManifest ? 'drive' : 'bundled',
    prunedFiles: dryRun ? orphanRelPaths.length : prunedCount,
    photosJsonChanged,
    bundleSizeMB
  };

  appendStepSummary(stepSummaryPath, summary);
  logger.log('[sync] Summary:', JSON.stringify(summary));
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
    targetDir: getFlagVal('--target-dir') || process.env.SYNC_TARGET_DIR || '',
    dryRun: args.has('--dry-run') || process.env.DRY_RUN === 'true',
    allowMassDelete: args.has('--allow-mass-delete') || process.env.ALLOW_MASS_DELETE === 'true',
    concurrency: Number(getFlagVal('--concurrency') || process.env.SYNC_CONCURRENCY || 6),
    trigger: getFlagVal('--trigger') || process.env.SYNC_TRIGGER || 'manual'
  };
}

async function main() {
  const { targetDir, dryRun, allowMassDelete, concurrency, trigger } = parseCliArgs(process.argv);

  if (!targetDir) {
    throw new Error('Missing --target-dir=<path> (or SYNC_TARGET_DIR).');
  }

  const serviceAccount = parseServiceAccountJson(process.env.GDRIVE_SERVICE_ACCOUNT_JSON);
  const rootFolderId = extractDriveFolderId(process.env.GDRIVE_ROOT_FOLDER_ID);
  if (!rootFolderId) {
    throw new Error('Missing required environment variable: GDRIVE_ROOT_FOLDER_ID');
  }

  const driveClient = createDriveClient(serviceAccount);
  await runDriveSync({
    targetDir,
    driveClient,
    rootFolderId,
    dryRun,
    allowMassDelete,
    concurrency,
    trigger
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error('[sync] FATAL:', err.message);
    process.exit(1);
  });
}
