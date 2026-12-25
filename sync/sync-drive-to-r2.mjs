import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDriveClient } from './lib/drive.mjs';
import {
  processAboutImage,
  processGalleryImage,
  processHeroImage
} from './lib/image.mjs';
import { createR2Client } from './lib/r2.mjs';
import {
  assertSafetyGuard,
  assignCategoryIds,
  buildAboutR2Key,
  buildGalleryR2Key,
  computeHeroVersion,
  extractDriveFolderId,
  generateSiteConfigJs,
  getFileFingerprint,
  normalizeBaseUrl,
  parseServiceAccountJson,
  runWithConcurrency,
  titleFromFilename
} from './lib/utils.mjs';

const MANIFEST_KEY = 'data/sync-manifest.json';
const PHOTOS_JSON_KEY = 'data/photos.json';
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
const HERO_CACHE = 'public, max-age=300, must-revalidate';
const JSON_CACHE = 'public, max-age=60, must-revalidate';

/**
 * Execute an incremental Google Drive -> Cloudflare R2 sync.
 * Accepts injected drive/r2/imageProcessor dependencies for testability.
 */
export async function runSync({
  drive,
  r2,
  imageProcessor = {
    processGalleryImage,
    processHeroImage,
    processAboutImage
  },
  rootFolderId,
  r2PublicBase,
  dryRun = false,
  allowMassDelete = false,
  concurrency = 6,
  checkpointEvery = 150,
  siteConfigPath = null
}) {
  if (!rootFolderId) {
    throw new Error('Missing GDRIVE_ROOT_FOLDER_ID.');
  }
  const cleanPublicBase = normalizeBaseUrl(r2PublicBase);
  if (!cleanPublicBase) {
    throw new Error('Missing R2_PUBLIC_URL.');
  }

  console.log(`[sync] Starting Google Drive -> Cloudflare R2 sync (dryRun=${dryRun}, allowMassDelete=${allowMassDelete})`);

  // 1. Load previous sync manifest & photos.json from R2
  const oldManifestRaw = await r2.getJson(MANIFEST_KEY);
  const oldManifest = {
    version: 1,
    gallery: (oldManifestRaw && typeof oldManifestRaw.gallery === 'object' && oldManifestRaw.gallery) || {},
    hero: Array.isArray(oldManifestRaw?.hero) ? oldManifestRaw.hero : [],
    about: oldManifestRaw?.about || null
  };
  const oldPhotosJson = await r2.getJson(PHOTOS_JSON_KEY);
  const oldGalleryCount = Object.keys(oldManifest.gallery).length;
  console.log(`[sync] Existing R2 manifest: ${oldGalleryCount} gallery photo(s), ${oldManifest.hero.length} hero slot(s).`);

  // 2. Scan Google Drive root folder
  const scan = await drive.scanArchiveRoot(rootFolderId);
  const scannedTotal = scan.rolls.reduce((sum, r) => sum + r.files.length, 0);
  console.log(
    `[sync] Google Drive scan: ${scan.rolls.length} roll(s), ${scannedTotal} gallery photo(s), ` +
    `${scan.heroFiles.length} _hero photo(s), _about=${scan.aboutFile ? 'yes' : 'no'}.`
  );

  // Pre-flight safety guard before any network downloads or R2 writes
  assertSafetyGuard({
    oldCount: oldGalleryCount,
    newCount: scannedTotal,
    allowMassDelete
  });

  const categoryIdMap = assignCategoryIds(scan.rolls);

  // 3. Build work list for gallery photos (incremental diff by Drive file ID + fingerprint)
  const workingGalleryManifest = { ...oldManifest.gallery };
  const nextGalleryManifest = {};
  const uploadTasks = [];
  let reusedCount = 0;

  for (const roll of scan.rolls) {
    const catId = categoryIdMap.get(roll.id);
    for (const file of roll.files) {
      const fp = getFileFingerprint(file);
      const cached = oldManifest.gallery[file.id];
      if (
        cached &&
        cached.md5 === fp &&
        cached.r2Key &&
        cached.thumb &&
        Number.isFinite(cached.width) &&
        Number.isFinite(cached.height)
      ) {
        nextGalleryManifest[file.id] = cached;
        reusedCount++;
      } else {
        uploadTasks.push({
          file,
          fp,
          catId,
          rollName: roll.name,
          r2Key: buildGalleryR2Key(file.id, fp)
        });
      }
    }
  }

  console.log(`[sync] Gallery diff: ${reusedCount} unchanged (reused), ${uploadTasks.length} new/modified to process.`);

  let uploadedGalleryCount = 0;
  let failedGalleryCount = 0;
  let uploadsSinceCheckpoint = 0;

  // Serialize checkpoint writes so concurrent workers don't collide on manifest updates
  let checkpointChain = Promise.resolve();
  function maybeCheckpoint() {
    if (dryRun || checkpointEvery <= 0 || uploadsSinceCheckpoint < checkpointEvery) return;
    uploadsSinceCheckpoint = 0;
    const snapshot = {
      version: 1,
      updatedAt: new Date().toISOString(),
      gallery: { ...workingGalleryManifest },
      hero: oldManifest.hero,
      about: oldManifest.about
    };
    checkpointChain = checkpointChain.then(async () => {
      console.log(`[sync] Saving manifest checkpoint (${Object.keys(snapshot.gallery).length} tracked gallery photos)...`);
      await r2.putJson(MANIFEST_KEY, snapshot, { cacheControl: 'no-store' });
    });
  }

  await runWithConcurrency(uploadTasks, concurrency, async (task) => {
    try {
      if (dryRun) {
        nextGalleryManifest[task.file.id] = {
          md5: task.fp,
          r2Key: task.r2Key,
          width: 1920,
          height: 1280,
          aspectRatio: 1.5,
          thumb: ''
        };
        uploadedGalleryCount++;
        return;
      }

      const rawBuf = await drive.downloadFileBuffer(task.file.id);
      const processed = await imageProcessor.processGalleryImage(rawBuf);
      await r2.putBuffer(task.r2Key, processed.buffer, {
        contentType: 'image/webp',
        cacheControl: IMMUTABLE_CACHE
      });

      const entry = {
        md5: task.fp,
        r2Key: task.r2Key,
        width: processed.width,
        height: processed.height,
        aspectRatio: processed.aspectRatio,
        thumb: processed.thumb
      };
      nextGalleryManifest[task.file.id] = entry;
      workingGalleryManifest[task.file.id] = entry;
      uploadedGalleryCount++;
      uploadsSinceCheckpoint++;

      if (uploadedGalleryCount % 25 === 0 || uploadedGalleryCount === uploadTasks.length) {
        console.log(`[sync] Uploaded ${uploadedGalleryCount}/${uploadTasks.length} new/modified gallery photo(s)...`);
      }
      maybeCheckpoint();
    } catch (err) {
      failedGalleryCount++;
      console.warn(`[sync] Skipping unreadable photo "${task.rollName}/${task.file.name}" (${task.file.id}): ${err.message}`);
    }
  });
  await checkpointChain;

  // Post-conversion safety guard so widespread decode errors cannot wipe the live archive
  const successfulGalleryCount = Object.keys(nextGalleryManifest).length;
  assertSafetyGuard({
    oldCount: oldGalleryCount,
    newCount: successfulGalleryCount,
    allowMassDelete
  });

  // 4. Sync optional _hero folder (requires 3 valid images to override built-in hero slides)
  let nextHeroManifest = [];
  let uploadedHeroCount = 0;
  let useR2Hero = false;
  let heroVersion = '';

  if (scan.heroFiles.length >= 3) {
    const heroCandidates = scan.heroFiles.slice(0, 3);
    const oldHeroBySlot = new Map(oldManifest.hero.map((h) => [h.slot, h]));
    let allHeroOk = true;

    for (let i = 0; i < 3; i++) {
      const slot = i + 1;
      const file = heroCandidates[i];
      const fp = getFileFingerprint(file);
      const r2Key = `images/hero-${slot}.webp`;
      const prev = oldHeroBySlot.get(slot);

      if (prev && prev.driveFileId === file.id && prev.md5 === fp && prev.r2Key === r2Key) {
        nextHeroManifest.push(prev);
        continue;
      }

      try {
        if (!dryRun) {
          const rawBuf = await drive.downloadFileBuffer(file.id);
          const processed = await imageProcessor.processHeroImage(rawBuf);
          await r2.putBuffer(r2Key, processed.buffer, {
            contentType: 'image/webp',
            cacheControl: HERO_CACHE
          });
        }
        nextHeroManifest.push({ slot, driveFileId: file.id, md5: fp, r2Key });
        uploadedHeroCount++;
      } catch (err) {
        allHeroOk = false;
        console.warn(`[sync] Failed to process _hero slot ${slot} ("${file.name}"): ${err.message}`);
      }
    }

    if (allHeroOk && nextHeroManifest.length === 3) {
      useR2Hero = true;
      heroVersion = computeHeroVersion(heroCandidates);
    } else {
      nextHeroManifest = oldManifest.hero;
    }
  } else if (scan.heroFiles.length > 0) {
    console.warn(`[sync] _hero folder has ${scan.heroFiles.length} image(s); need 3 images to activate R2 hero slides (keeping bundled hero images).`);
  }

  // 5. Sync optional _about portrait
  let nextAboutManifest = null;
  let uploadedAboutCount = 0;
  if (scan.aboutFile) {
    const fp = getFileFingerprint(scan.aboutFile);
    const prev = oldManifest.about;
    if (prev && prev.driveFileId === scan.aboutFile.id && prev.md5 === fp && prev.r2Key) {
      nextAboutManifest = prev;
    } else {
      const r2Key = buildAboutR2Key(scan.aboutFile.id, fp);
      try {
        if (!dryRun) {
          const rawBuf = await drive.downloadFileBuffer(scan.aboutFile.id);
          const processed = await imageProcessor.processAboutImage(rawBuf);
          await r2.putBuffer(r2Key, processed.buffer, {
            contentType: 'image/webp',
            cacheControl: IMMUTABLE_CACHE
          });
        }
        nextAboutManifest = { driveFileId: scan.aboutFile.id, md5: fp, r2Key };
        uploadedAboutCount = 1;
      } catch (err) {
        console.warn(`[sync] Failed to process _about portrait ("${scan.aboutFile.name}"): ${err.message}`);
        nextAboutManifest = prev || null;
      }
    }
  }

  // 6. Assemble deterministic photos.json payload
  const categories = [];
  const photos = [];
  let sortOrder = 0;

  for (const roll of scan.rolls) {
    const catId = categoryIdMap.get(roll.id);
    let rollPhotoCount = 0;

    for (const file of roll.files) {
      const entry = nextGalleryManifest[file.id];
      if (!entry) continue;
      sortOrder++;
      rollPhotoCount++;
      photos.push({
        id: sortOrder,
        src: `/${entry.r2Key}`,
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
  if (nextAboutManifest?.r2Key) {
    nextPhotosJson.aboutImage = `/${nextAboutManifest.r2Key}`;
  }

  // 7. Compute orphan keys to prune (strictly scoped to images/gallery/ and images/about/)
  const activeKeys = new Set();
  for (const entry of Object.values(nextGalleryManifest)) {
    if (entry?.r2Key) activeKeys.add(entry.r2Key);
  }
  if (nextAboutManifest?.r2Key) {
    activeKeys.add(nextAboutManifest.r2Key);
  }

  const candidateKeysToCheck = new Set();
  for (const entry of Object.values(oldManifest.gallery)) {
    if (entry?.r2Key) candidateKeysToCheck.add(entry.r2Key);
  }
  if (oldManifest.about?.r2Key) {
    candidateKeysToCheck.add(oldManifest.about.r2Key);
  }
  if (typeof r2.listKeys === 'function') {
    const [existingGalleryKeys, existingAboutKeys] = await Promise.all([
      r2.listKeys('images/gallery/'),
      r2.listKeys('images/about/')
    ]);
    for (const k of existingGalleryKeys) candidateKeysToCheck.add(k);
    for (const k of existingAboutKeys) candidateKeysToCheck.add(k);
  }

  const orphanKeys = Array.from(candidateKeysToCheck).filter(
    (k) => (k.startsWith('images/gallery/') || k.startsWith('images/about/')) && !activeKeys.has(k)
  );

  // 8. Publish photos.json & manifest FIRST, then prune orphan keys (zero 404 window)
  const photosJsonChanged = JSON.stringify(oldPhotosJson) !== JSON.stringify(nextPhotosJson);
  const manifestChanged =
    !oldManifestRaw ||
    uploadedGalleryCount > 0 ||
    uploadedHeroCount > 0 ||
    uploadedAboutCount > 0 ||
    orphanKeys.length > 0 ||
    JSON.stringify(oldManifest.gallery) !== JSON.stringify(nextGalleryManifest) ||
    JSON.stringify(oldManifest.hero) !== JSON.stringify(nextHeroManifest) ||
    JSON.stringify(oldManifest.about) !== JSON.stringify(nextAboutManifest);

  let prunedCount = 0;

  if (!dryRun) {
    if (!oldManifestRaw && typeof r2.ensureCors === 'function') {
      await r2.ensureCors(['*']);
    }

    if (photosJsonChanged || !oldPhotosJson) {
      await r2.putJson(PHOTOS_JSON_KEY, nextPhotosJson, { cacheControl: JSON_CACHE });
      console.log(`[sync] Published ${PHOTOS_JSON_KEY} (${categories.length} rolls, ${photos.length} photos).`);
    } else {
      console.log(`[sync] ${PHOTOS_JSON_KEY} is unchanged; skipping JSON upload.`);
    }

    if (manifestChanged) {
      const nextManifest = {
        version: 1,
        updatedAt: new Date().toISOString(),
        gallery: nextGalleryManifest,
        hero: nextHeroManifest,
        about: nextAboutManifest
      };
      await r2.putJson(MANIFEST_KEY, nextManifest, { cacheControl: 'no-store' });
    }

    if (orphanKeys.length > 0) {
      prunedCount = await r2.deleteKeys(orphanKeys);
      console.log(`[sync] Pruned ${prunedCount} removed/replaced R2 image object(s).`);
    }
  } else {
    console.log(`[sync:dry-run] Would publish photos.json (changed=${photosJsonChanged}) and prune ${orphanKeys.length} orphan key(s).`);
  }

  // 9. Optionally update site-config.js only when values actually changed
  let siteConfigUpdated = false;
  if (siteConfigPath) {
    const nextConfigText = generateSiteConfigJs({
      r2PublicBase: cleanPublicBase,
      useR2Hero,
      heroVersion
    });
    const prevConfigText = fs.existsSync(siteConfigPath) ? fs.readFileSync(siteConfigPath, 'utf8') : '';
    if (prevConfigText !== nextConfigText) {
      if (!dryRun) {
        fs.writeFileSync(siteConfigPath, nextConfigText, 'utf8');
      }
      siteConfigUpdated = true;
      console.log(`[sync] ${dryRun ? '[dry-run] Would update' : 'Updated'} ${siteConfigPath}.`);
    }
  }

  const summary = {
    dryRun,
    rolls: categories.length,
    photos: photos.length,
    reusedGallery: reusedCount,
    uploadedGallery: uploadedGalleryCount,
    failedGallery: failedGalleryCount,
    uploadedHero: uploadedHeroCount,
    useR2Hero,
    heroVersion,
    uploadedAbout: uploadedAboutCount,
    hasR2About: Boolean(nextAboutManifest?.r2Key),
    prunedKeys: dryRun ? orphanKeys.length : prunedCount,
    photosJsonChanged,
    siteConfigUpdated
  };

  console.log('[sync] Summary:', JSON.stringify(summary));
  return summary;
}

function parseCliArgs(argv) {
  const args = new Set(argv.slice(2));
  const getFlagVal = (name) => {
    const prefix = `${name}=`;
    for (const a of argv.slice(2)) {
      if (a.startsWith(prefix)) return a.slice(prefix.length);
    }
    return null;
  };

  const dryRun = args.has('--dry-run') || process.env.DRY_RUN === 'true';
  const allowMassDelete = args.has('--allow-mass-delete') || process.env.ALLOW_MASS_DELETE === 'true';
  const writeSiteConfig = args.has('--write-site-config') || process.env.WRITE_SITE_CONFIG === 'true';
  const siteConfigArg = getFlagVal('--site-config');
  const concurrency = Number(getFlagVal('--concurrency') || process.env.SYNC_CONCURRENCY || 6);

  return { dryRun, allowMassDelete, writeSiteConfig, siteConfigArg, concurrency };
}

async function main() {
  const { dryRun, allowMassDelete, writeSiteConfig, siteConfigArg, concurrency } = parseCliArgs(process.argv);

  const serviceAccount = parseServiceAccountJson(process.env.GDRIVE_SERVICE_ACCOUNT_JSON);
  const rootFolderId = extractDriveFolderId(process.env.GDRIVE_ROOT_FOLDER_ID);
  const r2AccountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const r2Endpoint = (process.env.R2_ENDPOINT || '').trim();
  const r2AccessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const r2SecretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const r2Bucket = (process.env.R2_BUCKET_NAME || '').trim();
  const r2PublicBase = normalizeBaseUrl(process.env.R2_PUBLIC_URL);

  const missing = [];
  if (!rootFolderId) missing.push('GDRIVE_ROOT_FOLDER_ID');
  if (!r2AccountId && !r2Endpoint) missing.push('R2_ACCOUNT_ID');
  if (!r2AccessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!r2SecretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (!r2Bucket) missing.push('R2_BUCKET_NAME');
  if (!r2PublicBase) missing.push('R2_PUBLIC_URL');

  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(', ')}`);
  }

  const drive = createDriveClient(serviceAccount);
  const r2 = createR2Client({
    accountId: r2AccountId,
    endpoint: r2Endpoint || undefined,
    accessKeyId: r2AccessKeyId,
    secretAccessKey: r2SecretAccessKey,
    bucket: r2Bucket
  });

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const siteConfigPath = siteConfigArg
    ? path.resolve(siteConfigArg)
    : writeSiteConfig
      ? path.resolve(__dirname, '../site-config.js')
      : null;

  await runSync({
    drive,
    r2,
    rootFolderId,
    r2PublicBase,
    dryRun,
    allowMassDelete,
    concurrency,
    siteConfigPath
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error('[sync] FATAL:', err.message);
    process.exit(1);
  });
}
